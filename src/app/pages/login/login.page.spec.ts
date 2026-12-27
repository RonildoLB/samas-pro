import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LoginPage } from './login.page';
import { ModoService } from '../../services/modo.service';

describe('LoginPage', () => {
  let entrar: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<LoginPage>;

  beforeEach(async () => {
    entrar = vi.fn().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [{
        provide: ModoService,
        useValue: { aviso: null, entrar, tentarLocalDeNovo: vi.fn() },
      }],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    fixture.componentInstance.loginForm.patchValue({ login: 'usuario', senha: 'senha' });
  });

  it('não solicita persistência da sessão quando continuar conectado está desmarcado', async () => {
    await fixture.componentInstance.login();

    expect(entrar).toHaveBeenCalledWith('usuario', 'senha', false);
  });

  it('solicita persistência da sessão quando continuar conectado está marcado', async () => {
    fixture.componentInstance.loginForm.controls.continuarConectado.setValue(true);

    await fixture.componentInstance.login();

    expect(entrar).toHaveBeenCalledWith('usuario', 'senha', true);
  });
});
