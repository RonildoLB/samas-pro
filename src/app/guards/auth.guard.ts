import { Injectable } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivate, CanActivateChild, Router, UrlTree } from '@angular/router';
import { Modo, ModoService, Papel } from '../services/modo.service';

/*
  Porteiro das rotas do SAMAS (mesma ideia do AuthGuard do teste_possoagendar).

  Cada rota diz, em `data.modos`, em quais situações ela pode ser aberta:

    LOCAL    - celular na rede da fazenda: entra direto, sem login
    ONLINE   - fora da fazenda, logado, root conectado
    OFFLINE  - logado, root sem internet
    deslogado  - fora da fazenda e sem sessão: só a tela de login
    escolhendo - logado com mais de uma fazenda: só a lista de fazendas

  Se a situação atual não estiver na lista, o guard manda para a página certa
  (login, fazendas ou home). Opcionalmente, `data.papeis` restringe a rota a
  alguns papéis no acesso remoto (ex.: ['dono']).

  A segurança de verdade fica na API: sem token válido ela não devolve nada e
  recusa comandos que o papel não permite. O guard é a porta do app.
*/

export interface DadosRota {
  modos?: Modo[];
  papeis?: Papel[];
}

/** Página onde o usuário deve estar em cada situação */
const PAGINA_DO_MODO: Record<Modo, string> = {
  detectando: '/home',
  local: '/home',
  online: '/home',
  offline: '/home',
  deslogado: '/login',
  escolhendo: '/fazendas',
};

const MODOS_DO_APP: Modo[] = ['local', 'online', 'offline'];

@Injectable({
  providedIn: 'root'
})
export class AuthGuard implements CanActivate, CanActivateChild {
  private vigiando = false;

  constructor(private router: Router, private modo: ModoService) {}

  async canActivate(route: ActivatedRouteSnapshot): Promise<boolean | UrlTree> {
    // Na abertura do app espera descobrir se está na fazenda ou se há sessão
    await this.modo.iniciar();
    return this.verificar(route.data as DadosRota);
  }

  canActivateChild(route: ActivatedRouteSnapshot): Promise<boolean | UrlTree> {
    return this.canActivate(route);
  }

  private verificar(dados: DadosRota): boolean | UrlTree {
    const m = this.modo.modo;
    const modos = dados.modos ?? MODOS_DO_APP;

    if (!modos.includes(m)) {
      return this.router.parseUrl(PAGINA_DO_MODO[m]);
    }

    // Restrição por papel: só vale no acesso remoto (na rede local não há login)
    if (dados.papeis && this.modo.remoto) {
      const papel = this.modo.fazendaAtual?.papel;
      if (!papel || !dados.papeis.includes(papel)) {
        return this.router.parseUrl('/home');
      }
    }
    return true;
  }

  /**
   * Acompanha as mudanças de situação depois que o app abriu e leva o usuário
   * para a página certa: sessão expirou -> login; chegou na fazenda -> home;
   * "Trocar de fazenda" -> lista de fazendas. Chamado uma vez pelo AppComponent.
   */
  vigiar(): void {
    if (this.vigiando) return;
    this.vigiando = true;
    this.modo.modo$.subscribe(m => {
      // a primeira navegação é decidida pelo canActivate
      if (m === 'detectando' || !this.router.navigated) return;
      const destino = PAGINA_DO_MODO[m];
      const atual = this.router.url.split(/[?#]/)[0];
      const naPaginaCerta = MODOS_DO_APP.includes(m)
        ? atual !== '/login' && atual !== '/fazendas'
        : atual === destino;
      if (!naPaginaCerta) {
        void this.router.navigateByUrl(destino, { replaceUrl: true });
      }
    });
  }

  /** Sair: encerra a sessão na API e volta para o login (na fazenda, continua no LOCAL) */
  async logout(): Promise<void> {
    await this.modo.sair();
    const destino = PAGINA_DO_MODO[this.modo.modo];
    if (this.router.url.split(/[?#]/)[0] !== destino) {
      await this.router.navigateByUrl(destino, { replaceUrl: true });
    }
  }
}
