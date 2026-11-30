import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import {
  IonButtons,
  IonButton,
  IonContent,
  IonHeader,
  IonMenu,
  IonMenuToggle,
  IonTitle,
  IonToolbar,
  IonList,
  IonItem,
  IonLabel,
  IonToggle,
  IonIcon } from '@ionic/angular';
import { menu } from 'ionicons/icons';
import { NodeVisibilityService } from '../../services/node-visibility.service';
import { IndicadorModoComponent } from '../../components/indicador-modo/indicador-modo.component';

/*
  Moldura do app (igual ao MainComponent do teste_possoagendar): menu lateral,
  barra superior com o indicador LOCAL/ONLINE/OFFLINE e, dentro, as páginas
  protegidas pelo AuthGuard (<router-outlet>). A tela de login fica fora dela.
*/
@Component({
  selector: 'app-main',
  standalone: true,
  imports: [
    RouterOutlet,
    CommonModule,
    IonButtons,
    IonButton,
    IonContent,
    IonHeader,
    IonMenu,
    IonMenuToggle,
    IonTitle,
    IonToolbar,
    IonList,
    IonItem,
    IonLabel,
    IonToggle,
    IonIcon,
    IndicadorModoComponent
  ],
  templateUrl: './main.component.html',
  styleUrl: './main.component.scss'
})
export class MainComponent {
  menuIcon = menu;
  readonly nodes$: NodeVisibilityService['nodes$'];

  constructor(private nodeVisibility: NodeVisibilityService) {
    this.nodes$ = this.nodeVisibility.nodes$;
  }

  isNodeVisible(nodeId: number): boolean {
    return this.nodeVisibility.isNodeVisible(nodeId);
  }

  setNodeVisible(nodeId: number, visible: boolean): void {
    this.nodeVisibility.setNodeVisible(nodeId, visible);
  }
}
