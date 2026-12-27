import { Component, OnInit, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ModoService, mensagemDeErro } from '../../services/modo.service';

/*
  Tela de login separada (rota /login), no estilo do teste_possoagendar.
  Só abre quando o celular está fora da rede da fazenda e não há sessão
  (o AuthGuard garante). Depois de entrar, o AuthGuard leva para /home
  ou, se o usuário tiver mais de uma fazenda, para /fazendas.
*/
@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './login.page.html',
  styleUrls: ['./login.page.scss'],
})
export class LoginPage implements OnInit {
  loginForm = new FormGroup({
    login: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    senha: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    continuarConectado: new FormControl(false, { nonNullable: true }),
  });

  // signals: o app não usa zone.js, então o que muda depois de um await
  // precisa ser signal para a tela atualizar
  message = signal('');
  loginSuccessful = signal(true);
  mostrarSenha = signal(false);
  entrando = signal(false);
  procurandoLocal = signal(false);
  avisoLocal = signal<string | null>(null);

  constructor(public modo: ModoService) {}

  ngOnInit(): void {
    // ex.: "Sua sessão expirou. Entre de novo."
    if (this.modo.aviso) {
      this.loginSuccessful.set(false);
      this.message.set(this.modo.aviso);
    }
  }

  campoInvalido(nome: 'login' | 'senha'): boolean {
    const c = this.loginForm.controls[nome];
    return c.invalid && (c.touched || c.dirty);
  }

  async login(): Promise<void> {
    this.loginForm.markAllAsTouched();
    if (this.loginForm.invalid || this.entrando()) return;

    const { login, senha, continuarConectado } = this.loginForm.getRawValue();
    this.entrando.set(true);
    this.message.set('');
    try {
      await this.modo.entrar(login.trim(), senha, continuarConectado);
      this.loginSuccessful.set(true);
      this.message.set('Login bem-sucedido');
      this.loginForm.controls.senha.reset();
      // a navegação para /home ou /fazendas é feita pelo AuthGuard
    } catch (err) {
      this.loginSuccessful.set(false);
      this.message.set(mensagemDeErro(err, 'Não foi possível entrar.'));
    } finally {
      this.entrando.set(false);
    }
  }

  async tentarLocal(): Promise<void> {
    if (this.procurandoLocal()) return;
    this.procurandoLocal.set(true);
    this.avisoLocal.set(null);
    const ok = await this.modo.tentarLocalDeNovo();   // achou -> AuthGuard leva para /home
    this.procurandoLocal.set(false);
    if (!ok) this.avisoLocal.set('O sistema da fazenda não respondeu nesta rede.');
  }
}
