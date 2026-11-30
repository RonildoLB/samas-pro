import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, of, throwError, timeout } from 'rxjs';
import { catchError, map, switchMap, tap } from 'rxjs/operators';
import { ComandoRemoto, ModoService, mensagemDeErro } from './modo.service';

// Estrutura de um agendamento cru, como vem no array "schedulings" do /status
export interface SchedulingRaw {
  id: number;
  hr: number;
  min: number;
  dir: number;   // 1 = ligar (cw) | 2 = desligar (acw)
  canal: number; // 1 a 4
  prio: number;
}

// Estrutura de um nó (válvula), como vem no array retornado por /status
export interface NodeStatus {
  name_valve: string;
  ID_valve: number;
  estado_canal_1: number; // 0/1 - aberto ou fechado
  estado_canal_2: number;
  estado_canal_3?: number;
  estado_canal_4?: number;
  clock_updated: boolean;
  clock: string; // "DD/MM/AAAA HH:mm:ss"
  schedulings: SchedulingRaw[];
}

const HOST_STORAGE_KEY = 'samas_esp_host';
const HOST_PADRAO = 'esp.local';

/*
  Um só serviço para a tela, dois caminhos por baixo:
  - modo LOCAL: fala direto com o root (http://esp.local), como sempre.
  - modo ONLINE/OFFLINE: fala com a API (https://api.arvasys.cloud), que guarda
    os comandos numa fila; o root busca, executa e devolve o resultado.
  A home.page chama as mesmas funções nos dois casos e recebe as respostas no
  mesmo formato.
*/
@Injectable({ providedIn: 'root' })
export class EspService {
  constructor(private http: HttpClient, private modo: ModoService) {}

  // O hostname/IP é configurável (tela de Configurações) porque em alguns
  // hotspots (ex: quando o próprio celular que hospeda a rede tenta acessar)
  // a resolução mDNS de "esp.local" não funciona - nesses casos o usuário
  // pode digitar o IP direto (ex: 192.168.43.27) e o app passa a usar ele.
  getHost(): string {
    if (typeof localStorage === 'undefined') return HOST_PADRAO;
    const salvo = localStorage.getItem(HOST_STORAGE_KEY);
    return salvo && salvo.trim() ? salvo.trim() : HOST_PADRAO;
  }

  setHost(host: string) {
    if (typeof localStorage === 'undefined') return;
    const limpo = host.trim();
    if (limpo) {
      localStorage.setItem(HOST_STORAGE_KEY, limpo);
    } else {
      localStorage.removeItem(HOST_STORAGE_KEY); // vazio -> volta pro padrão esp.local
    }
  }

  isHostPadrao(): boolean {
    return this.getHost() === HOST_PADRAO;
  }

  private get baseUrl(): string {
    return `http://${this.getHost()}`;
  }

  /** true quando os comandos vão pela internet (fora da rede da fazenda) */
  get remoto(): boolean {
    return this.modo.remoto;
  }

  /** Tempo máximo para esperar a confirmação de um pulso */
  tempoLimitePulsoMs(): number {
    return this.modo.remoto ? 20_000 : 5_000;
  }

  // --- Funções que só existem na rede local (AP temporário / configuração) ---

  setTime(dia: number, mes: number, ano: number, hora: number, min: number, seg: number) {
    const url = `${this.baseUrl}/settime?dia=${dia}&mes=${mes}&ano=${ano}&hora=${hora}&min=${min}&seg=${seg}`;
    return this.http.get(url, { responseType: 'text' });
  }

  setWifi(ssid: string, pass: string) {
    const url = `${this.baseUrl}/wifi/update?ssid=${ssid}&pass=${pass}`;
    return this.http.get(url, { responseType: 'text' });
  }

  getTime() {
    return this.http.get(`${this.baseUrl}/gettime`);
  }

  // --- Status ---

  // Retorna a lista de todos os nós (válvulas) da malha. No modo local, além
  // de trazer o status, essa chamada também avisa o Mestre a adiar o
  // adormecimento dos nós em 10s (efeito colateral do lado do firmware).
  // No modo remoto, devolve o último /status que o root mandou para a API.
  getStatus(): Observable<NodeStatus[]> {
    if (this.modo.remoto) {
      return this.modo.estado().pipe(map(e => (Array.isArray(e.status) ? e.status : [])));
    }
    if (this.modo.modo !== 'local') {
      return throwError(() => new Error('Ainda detectando a rede'));
    }

    const headers = new HttpHeaders({
      'Connection': 'close'
    });

    return this.http.get<NodeStatus[]>(`${this.baseUrl}/status`, { headers }).pipe(
      timeout(5000),
      tap(() => this.modo.reportarLocal(true)),
      catchError(err => {
        this.modo.reportarLocal(false);
        return throwError(() => err);
      })
    );
  }

  // --- Comandos ---

  // Aciona um pulso em tempo real num nó/canal específico.
  // dir: 'cw' (ligar) ou 'acw' (desligar) | id: numero do nó | canal: 1 a 4
  // Devolve texto (JSON) no formato do firmware: {"status":"sucesso",...}
  // ou {"ok":false,"msg":"..."} quando o comando remoto não deu certo.
  pulseMotor(dir: 'cw' | 'acw', id: number, canal: number): Observable<string> {
    if (this.modo.remoto) {
      return this.modo.enviarComando('pulse', { no: id, dir, canal }).pipe(
        switchMap(c => this.modo.resultado(c.id, 12)),
        map(c => this.textoResultado(c)),
        catchError(err => of(JSON.stringify({ ok: false, msg: mensagemDeErro(err) })))
      );
    }
    return this.http.get(`${this.baseUrl}/pulse/${dir}/${id}?canal=${canal}`, {
      responseType: 'text',
    });
  }

  private textoResultado(c: ComandoRemoto): string {
    if (c.estado === 'concluido') {
      return JSON.stringify({ status: 'sucesso', msg: c.resposta || 'Comando executado com sucesso.' });
    }
    const motivo: Record<string, string> = {
      pendente: 'O sistema da fazenda ainda não buscou o comando.',
      entregue: 'O sistema da fazenda recebeu, mas ainda não confirmou.',
      expirado: 'O sistema da fazenda não buscou o comando a tempo.',
      cancelado: 'Comando cancelado.',
    };
    return JSON.stringify({ ok: false, msg: c.resposta || motivo[c.estado] || 'O comando falhou.' });
  }

  // Agendamento é por nó (targetId na URL) e inclui o canal.
  // No modo remoto entra na fila da API: funciona mesmo com o root offline
  // e é aplicado quando ele voltar (validade de 7 dias).
  adicionarAgendamento(targetId: number, id: number, hr: number, min: number, dir: number, canal: number, prio: number): Observable<unknown> {
    if (this.modo.remoto) {
      return this.modo.enviarComando('program_add', { no: targetId, sid: id, hr, min, dir, canal, prio });
    }
    const url = `${this.baseUrl}/program/add/${targetId}?id=${id}&hr=${hr}&min=${min}&dir=${dir}&canal=${canal}&prio=${prio}`;
    return this.http.get(url);
  }

  deletarAgendamento(targetId: number, id: number): Observable<unknown> {
    if (this.modo.remoto) {
      // Se o agendamento ainda está na fila (o root não buscou), só cancela.
      const naFila = this.modo.pendentes.find(c =>
        c.tipo === 'program_add' && c.estado === 'pendente' && c.params['sid'] === id && c.params['no'] === targetId);
      const excluir = () => this.modo.enviarComando('program_delete', { no: targetId, sid: id });
      if (naFila) {
        return this.modo.cancelarComando(naFila.id).pipe(
          tap(() => { this.modo.pendentes = this.modo.pendentes.filter(c => c.id !== naFila.id); }),
          catchError(() => excluir())   // já tinha saído para o root: manda excluir
        );
      }
      return excluir();
    }
    return this.http.get(`${this.baseUrl}/program/delete/${targetId}?id=${id}`);
  }
}
