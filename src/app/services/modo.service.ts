import { Injectable, NgZone } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { BehaviorSubject, Observable, Subscription, firstValueFrom, throwError, timer } from 'rxjs';
import { catchError, map, tap, timeout } from 'rxjs/operators';
import type { NodeStatus } from './esp.service';

/*
  Decide como o app fala com a fazenda:

  LOCAL    - o celular está na rede da fazenda: fala direto com o root
             (http://esp.local), sem login, como sempre foi.
  ONLINE   - fora da fazenda, logado, e o root está conectado à API:
             os comandos vão por https://api.arvasys.cloud e o root executa.
  OFFLINE  - logado, mas o root está sem internet há mais de 60 s:
             ligar/desligar ficam bloqueados; agendamentos entram na fila
             e são aplicados quando o root voltar.

  Ao abrir: testa o root local e a sessão salva ao mesmo tempo. O local vence.
  Fora da fazenda, testa o local de novo a cada 30 s (chegou na fazenda ->
  muda sozinho para LOCAL). No LOCAL, 3 falhas seguidas do /status levam para
  o modo remoto (ou para o login, se não houver sessão).
*/

export const API_URL = 'https://api.arvasys.cloud';

export type Modo = 'detectando' | 'local' | 'online' | 'offline' | 'deslogado' | 'escolhendo';
export type Papel = 'dono' | 'operador' | 'leitura';

export interface UsuarioRemoto {
  id: number;
  login: string;
  nome: string;
  admin: boolean;
}

export interface FazendaResumo {
  id: number;
  nome: string;
  papel: Papel;
  online: boolean;
  ultimo_contato: number | null;
}

export interface ComandoRemoto {
  id: number;
  tipo: 'pulse' | 'program_add' | 'program_delete' | 'restart';
  params: Record<string, number>;
  estado: 'pendente' | 'entregue' | 'concluido' | 'falhou' | 'expirado' | 'cancelado';
  criado_em: number;
  expira_em: number;
  ok: boolean | null;
  resposta: string | null;
}

export interface EstadoRemoto {
  id: number;
  nome: string;
  papel: Papel;
  agora: number;
  online: boolean;
  ultimo_contato: number | null;
  fw: number | null;
  status: NodeStatus[] | null;
  status_em: number | null;
  pendentes: ComandoRemoto[];
}

const CHAVE_TOKEN = 'samas_api_token';
const CHAVE_FAZENDA = 'samas_api_fazenda';
const CHAVE_HOST = 'samas_esp_host';   // a mesma do EspService
const HOST_PADRAO = 'esp.local';

const SONDA_LOCAL_MS = 2500;           // quanto esperar o root local responder
const INTERVALO_SONDA_LOCAL_MS = 30_000;
const FALHAS_LOCAIS_PARA_SAIR = 3;

function lerStorage(chave: string): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(chave); } catch { return null; }
}
function gravarStorage(chave: string, valor: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (valor === null) localStorage.removeItem(chave); else localStorage.setItem(chave, valor);
  } catch { /* modo privado: segue só em memória */ }
}

/* Mensagem legível de um erro da API ({erro, mensagem}) ou de rede */
export function mensagemDeErro(err: unknown, padrao = 'Não foi possível falar com o servidor.'): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Sem conexão com o servidor. Verifique a internet do celular.';
    const m = (err.error && typeof err.error === 'object') ? (err.error as { mensagem?: string }).mensagem : null;
    if (m) return m;
  }
  return padrao;
}

@Injectable({ providedIn: 'root' })
export class ModoService {
  private readonly modoSubject = new BehaviorSubject<Modo>('detectando');
  readonly modo$ = this.modoSubject.asObservable();

  private readonly usuarioSubject = new BehaviorSubject<UsuarioRemoto | null>(null);
  readonly usuario$ = this.usuarioSubject.asObservable();

  private readonly fazendaSubject = new BehaviorSubject<FazendaResumo | null>(null);
  readonly fazenda$ = this.fazendaSubject.asObservable();

  /** Fazendas que o usuário logado pode abrir */
  fazendas: FazendaResumo[] = [];
  /** Último contato do root com a API (epoch s, relógio do servidor) */
  ultimoContato: number | null = null;
  /** Diferença entre o relógio do servidor e o do celular (s) */
  private desvioRelogio = 0;
  /** true quando a última consulta à API falhou por falta de rede do celular */
  semServidor = false;
  /** Comandos ainda não executados pelo root (agendamentos feitos offline etc.) */
  pendentes: ComandoRemoto[] = [];
  /** Aviso para a tela de login (ex.: sessão expirada) */
  aviso: string | null = null;

  private token: string | null = lerStorage(CHAVE_TOKEN);
  private falhasLocais = 0;
  private sondaLocal?: Subscription;
  private inicio?: Promise<void>;

  constructor(private http: HttpClient, private zone: NgZone) {}

  get modo(): Modo { return this.modoSubject.value; }
  get remoto(): boolean { return this.modo === 'online' || this.modo === 'offline'; }
  get logado(): boolean { return !!this.token; }
  get fazendaAtual(): FazendaResumo | null { return this.fazendaSubject.value; }
  get usuario(): UsuarioRemoto | null { return this.usuarioSubject.value; }
  get podeComandar(): boolean { return !this.remoto || (this.fazendaAtual?.papel ?? 'leitura') !== 'leitura'; }

  /** Segundos desde o último contato do root com a API */
  segundosSemContato(): number | null {
    if (!this.ultimoContato) return null;
    return Math.max(0, Math.round(Date.now() / 1000 + this.desvioRelogio - this.ultimoContato));
  }

  private mudar(modo: Modo): void {
    if (this.modoSubject.value === modo) return;
    // Fora da fazenda (login, escolha ou remoto) continua procurando o root
    // local a cada 30 s; chegou na fazenda -> vira LOCAL sozinho.
    if (modo === 'local' || modo === 'detectando') this.pararSondaLocal();
    else this.iniciarSondaLocal();
    this.zone.run(() => this.modoSubject.next(modo));
  }

  /* ------------------------------------------------------------------ */
  /* Abertura do app                                                     */
  /* ------------------------------------------------------------------ */
  /**
   * Descobre o modo (LOCAL, sessão salva ou login). Pode ser chamado várias
   * vezes (AuthGuard, AppComponent): todos esperam a mesma detecção.
   */
  iniciar(): Promise<void> {
    return this.inicio ??= this.detectar();
  }

  private async detectar(): Promise<void> {
    this.mudar('detectando');

    const local = this.sondarLocal();
    const sessao = this.token ? this.carregarMe().then(() => true, () => false) : Promise.resolve(false);

    if (await local) {
      this.entrarLocal();
      return;
    }
    if (await sessao) {
      this.escolherFazendaInicial();
    } else {
      this.mudar('deslogado');
    }
  }

  /** Testa se o root responde na rede local (GET /status) */
  async sondarLocal(): Promise<boolean> {
    const host = (lerStorage(CHAVE_HOST) || '').trim() || HOST_PADRAO;
    try {
      await firstValueFrom(
        this.http.get(`http://${host}/status`, { headers: new HttpHeaders({ Connection: 'close' }) })
          .pipe(timeout(SONDA_LOCAL_MS))
      );
      return true;
    } catch {
      return false;   // sem resposta, tempo esgotado ou bloqueado pelo navegador
    }
  }

  async tentarLocalDeNovo(): Promise<boolean> {
    const ok = await this.sondarLocal();
    if (ok) this.entrarLocal();
    return ok;
  }

  private entrarLocal(): void {
    this.falhasLocais = 0;
    this.mudar('local');
  }

  /** O EspService avisa o resultado de cada /status local */
  reportarLocal(ok: boolean): void {
    if (this.modo !== 'local') return;
    if (ok) { this.falhasLocais = 0; return; }
    this.falhasLocais++;
    if (this.falhasLocais < FALHAS_LOCAIS_PARA_SAIR) return;
    this.falhasLocais = 0;
    if (this.token) {
      this.carregarMe().then(() => this.escolherFazendaInicial(), () => this.mudar('deslogado'));
    } else {
      this.mudar('deslogado');
    }
  }

  private iniciarSondaLocal(): void {
    if (this.sondaLocal) return;
    this.sondaLocal = timer(INTERVALO_SONDA_LOCAL_MS, INTERVALO_SONDA_LOCAL_MS).subscribe(async () => {
      if (!this.remoto && this.modo !== 'deslogado' && this.modo !== 'escolhendo') return;
      if (await this.sondarLocal()) this.entrarLocal();
    });
  }

  private pararSondaLocal(): void {
    this.sondaLocal?.unsubscribe();
    this.sondaLocal = undefined;
  }

  /* ------------------------------------------------------------------ */
  /* Login                                                               */
  /* ------------------------------------------------------------------ */
  async entrar(login: string, senha: string, continuarConectado: boolean): Promise<void> {
    const r = await firstValueFrom(this.http.post<{ token: string; usuario: UsuarioRemoto; fazendas: FazendaResumo[] }>(
      `${API_URL}/auth/login`, { login, senha }));
    this.token = r.token;
    gravarStorage(CHAVE_TOKEN, continuarConectado ? r.token : null);
    this.usuarioSubject.next(r.usuario);
    this.fazendas = r.fazendas;
    this.aviso = null;
    this.escolherFazendaInicial();
  }

  async sair(): Promise<void> {
    const t = this.token;
    this.limparSessao();
    if (t) {
      try {
        await firstValueFrom(this.http.post(`${API_URL}/auth/logout`, {}, { headers: { Authorization: `Bearer ${t}` } }));
      } catch { /* a sessão expira sozinha no servidor */ }
    }
    if (this.modo !== 'local') this.mudar('deslogado');
  }

  private limparSessao(): void {
    this.token = null;
    gravarStorage(CHAVE_TOKEN, null);
    this.usuarioSubject.next(null);
    this.fazendaSubject.next(null);
    this.fazendas = [];
    this.pendentes = [];
    this.ultimoContato = null;
  }

  private sessaoExpirou(): void {
    this.limparSessao();
    this.aviso = 'Sua sessão expirou. Entre de novo.';
    if (this.modo !== 'local') this.mudar('deslogado');
  }

  private async carregarMe(): Promise<void> {
    try {
      const r = await firstValueFrom(this.http.get<{ usuario: UsuarioRemoto; fazendas: FazendaResumo[] }>(
        `${API_URL}/me`, { headers: this.cabecalhos() }).pipe(timeout(10_000)));
      this.usuarioSubject.next(r.usuario);
      this.fazendas = r.fazendas;
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401) this.sessaoExpirou();
      throw err;
    }
  }

  private escolherFazendaInicial(): void {
    const salva = Number(lerStorage(CHAVE_FAZENDA));
    const f = this.fazendas.find(x => x.id === salva) ?? (this.fazendas.length === 1 ? this.fazendas[0] : null);
    if (f) this.selecionarFazenda(f);
    else this.mudar('escolhendo');
  }

  /** Abre uma fazenda no modo remoto */
  selecionarFazenda(f: FazendaResumo): void {
    gravarStorage(CHAVE_FAZENDA, String(f.id));
    this.pendentes = [];
    this.ultimoContato = f.ultimo_contato;
    this.semServidor = false;
    this.fazendaSubject.next(f);
    this.mudar(f.online ? 'online' : 'offline');
  }

  /** Volta para a lista de fazendas (usuário com mais de uma) */
  async trocarFazenda(): Promise<void> {
    try { await this.carregarMe(); } catch { /* usa a lista que já tem */ }
    this.fazendaSubject.next(null);
    this.mudar('escolhendo');
  }

  /* ------------------------------------------------------------------ */
  /* Chamadas à API (usadas pelo EspService no modo remoto)              */
  /* ------------------------------------------------------------------ */
  private cabecalhos(): HttpHeaders {
    return new HttpHeaders(this.token ? { Authorization: `Bearer ${this.token}` } : {});
  }

  private urlFazenda(): string {
    const f = this.fazendaAtual;
    if (!f) throw new Error('Nenhuma fazenda aberta');
    return `${API_URL}/fazendas/${f.id}`;
  }

  private tratarErro = (err: unknown) => {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 401) this.sessaoExpirou();
      if (err.status === 404 && this.remoto) {
        /* a fazenda foi removida deste usuário */
        this.fazendaSubject.next(null);
        this.mudar('escolhendo');
      }
    }
    return throwError(() => err);
  };

  /** Estado da fazenda aberta: online/offline, último /status e pendências */
  estado(): Observable<EstadoRemoto> {
    return this.http.get<EstadoRemoto>(`${this.urlFazenda()}/estado`, { headers: this.cabecalhos() }).pipe(
      timeout(10_000),
      tap(e => {
        this.semServidor = false;
        this.desvioRelogio = e.agora - Date.now() / 1000;
        this.ultimoContato = e.ultimo_contato;
        this.pendentes = e.pendentes || [];
        const f = this.fazendaAtual;
        if (f && (f.online !== e.online || f.papel !== e.papel || f.nome !== e.nome)) {
          this.fazendaSubject.next({ ...f, online: e.online, papel: e.papel, nome: e.nome, ultimo_contato: e.ultimo_contato });
        }
        if (this.remoto) this.mudar(e.online ? 'online' : 'offline');
      }),
      catchError(err => {
        const semRede = !(err instanceof HttpErrorResponse) || err.status === 0;
        if (semRede) {
          /* o celular não alcança o servidor: não dá para comandar nada */
          this.semServidor = true;
          if (this.remoto) this.mudar('offline');
        }
        return this.tratarErro(err);
      })
    );
  }

  enviarComando(tipo: ComandoRemoto['tipo'], params: Record<string, number | string>): Observable<ComandoRemoto> {
    return this.http.post<{ comando: ComandoRemoto }>(`${this.urlFazenda()}/comandos`, { tipo, params }, { headers: this.cabecalhos() })
      .pipe(
        timeout(10_000),
        map(r => r.comando),
        tap(c => { if (c.estado === 'pendente') this.pendentes = [...this.pendentes, c]; }),
        catchError(this.tratarErro)
      );
  }

  /** Espera o root executar (o servidor segura a resposta até `espera` s) */
  resultado(id: number, espera = 12): Observable<ComandoRemoto> {
    return this.http.get<{ comando: ComandoRemoto }>(`${this.urlFazenda()}/comandos/${id}?espera=${espera}`, { headers: this.cabecalhos() })
      .pipe(timeout((espera + 8) * 1000), map(r => r.comando), catchError(this.tratarErro));
  }

  cancelarComando(id: number): Observable<unknown> {
    return this.http.delete(`${this.urlFazenda()}/comandos/${id}`, { headers: this.cabecalhos() }).pipe(catchError(this.tratarErro));
  }
}
