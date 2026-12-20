import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, signal } from '@angular/core';
import { AsyncPipe } from '@angular/common';
import { Subscription, timer } from 'rxjs';
import { ModoService } from '../../services/modo.service';
import { AuthGuard } from '../../guards/auth.guard';

/*
  Indicador na barra superior:
    LOCAL   (verde)    - na rede da fazenda, sem login
    ONLINE  (azul)     - fora da fazenda, logado, root conectado
    OFFLINE (vermelho) - logado, mas o root está sem internet
  Tocar abre os detalhes (fazenda, último contato) e o botão Sair.
*/
@Component({
  selector: 'app-indicador-modo',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './indicador-modo.component.html',
  styleUrls: ['./indicador-modo.component.scss'],
})
export class IndicadorModoComponent implements OnInit, OnDestroy {
  aberto = false;
  agora = signal(Date.now());   // signal: sem zone.js, o timer não redesenha a tela sozinho
  readonly nomeInicialVisivel = signal(true);
  readonly modo$: ModoService['modo$'];
  readonly fazenda$: ModoService['fazenda$'];
  readonly usuario$: ModoService['usuario$'];
  private relogio?: Subscription;
  private ocultarNome?: Subscription;

  constructor(public modo: ModoService, private authGuard: AuthGuard) {
    this.modo$ = modo.modo$;
    this.fazenda$ = modo.fazenda$;
    this.usuario$ = modo.usuario$;
  }

  ngOnInit(): void {
    // atualiza o "visto há X min"
    this.relogio = timer(0, 15_000).subscribe(() => this.agora.set(Date.now()));
    this.ocultarNome = timer(5_000).subscribe(() => this.nomeInicialVisivel.set(false));
  }

  ngOnDestroy(): void {
    this.relogio?.unsubscribe();
    this.ocultarNome?.unsubscribe();
  }

  // O ion-toolbar recorta o que abre dentro dele (contain: content): o painel
  // é levado para o <body> assim que aparece.
  @ViewChild('painel') set painel(el: ElementRef<HTMLElement> | undefined) {
    if (el && el.nativeElement.parentElement !== document.body) {
      document.body.appendChild(el.nativeElement);
    }
  }

  alternar(ev: Event): void {
    ev.stopPropagation();
    this.aberto = !this.aberto;
  }

  @HostListener('document:click')
  fechar(): void {
    this.aberto = false;
  }

  vistoHa(): string {
    this.agora();   // lê o signal: a tela recalcula a cada tick do relógio
    const s = this.modo.segundosSemContato();
    if (s === null) return 'nunca se conectou';
    if (s < 90) return 'visto agora há pouco';
    if (s < 3600) return `visto há ${Math.round(s / 60)} min`;
    if (s < 86400) return `visto há ${Math.round(s / 3600)} h`;
    return `visto há ${Math.round(s / 86400)} dia(s)`;
  }

  async trocarFazenda(ev: Event): Promise<void> {
    ev.stopPropagation();
    this.aberto = false;
    await this.modo.trocarFazenda();   // vira 'escolhendo' -> AuthGuard abre /fazendas
  }

  async sair(ev: Event): Promise<void> {
    ev.stopPropagation();
    this.aberto = false;
    await this.authGuard.logout();
  }
}
