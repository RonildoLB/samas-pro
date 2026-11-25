import { Routes } from '@angular/router';
import { AuthGuard } from './guards/auth.guard';
import { MainComponent } from './pages/main/main.component';

/*
  Estrutura (igual à do teste_possoagendar):
    /login     tela de login separada (só quando está fora da fazenda e sem sessão)
    /fazendas  escolha da fazenda (usuário com mais de uma)
    /home      o app, dentro do MainComponent (menu + barra com LOCAL/ONLINE/OFFLINE)

  O AuthGuard confere `data.modos` e manda cada um para a página certa.
*/
export const routes: Routes = [
  {
    path: '',
    redirectTo: 'home',
    pathMatch: 'full',
  },
  {
    path: '',
    component: MainComponent,
    canActivate: [AuthGuard],
    canActivateChild: [AuthGuard],
    data: { modos: ['local', 'online', 'offline'] },
    children: [
      {
        path: 'home',
        loadComponent: () => import('./pages/home/home.page').then((m) => m.HomePage),
        data: { modos: ['local', 'online', 'offline'] },
      },
      // Exemplo de página só para donos no acesso remoto:
      // {
      //   path: 'configuracoes',
      //   loadComponent: () => import('./pages/configuracoes/configuracoes.page').then((m) => m.ConfiguracoesPage),
      //   data: { modos: ['local', 'online', 'offline'], papeis: ['dono'] },
      // },
    ],
  },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login.page').then((m) => m.LoginPage),
    canActivate: [AuthGuard],
    data: { modos: ['deslogado'] },
  },
  {
    path: 'fazendas',
    loadComponent: () => import('./pages/fazendas/fazendas.page').then((m) => m.FazendasPage),
    canActivate: [AuthGuard],
    data: { modos: ['escolhendo'] },
  },
  {
    path: '**',
    redirectTo: 'home',
  },
];
