import { Component } from '@angular/core';
import { AsyncPipe } from '@angular/common';
import { AuthGuard } from '../../guards/auth.guard';
import { FazendaResumo, ModoService } from '../../services/modo.service';

/*
  Escolha da fazenda (rota /fazendas): aparece depois do login quando o
  usuário tem acesso a mais de uma fazenda, ou pelo "Trocar de fazenda".
  Ao escolher, o AuthGuard leva para /home.
*/
@Component({
  selector: 'app-fazendas',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './fazendas.page.html',
  styleUrls: ['../login/login.page.scss'],
})
export class FazendasPage {
  readonly usuario$: ModoService['usuario$'];

  constructor(private modo: ModoService, private authGuard: AuthGuard) {
    this.usuario$ = modo.usuario$;
  }

  get fazendas(): FazendaResumo[] {
    return this.modo.fazendas;
  }

  abrir(f: FazendaResumo): void {
    this.modo.selecionarFazenda(f);
  }

  sair(): void {
    void this.authGuard.logout();
  }
}
