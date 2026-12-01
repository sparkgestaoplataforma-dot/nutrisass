import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { gerarCpfValido } from './utils/cpf';
import { entrarNaClinicaViaApi } from './utils/api-helpers';

/**
 * Seleção de clínica, troca de clínica e consentimento de compartilhamento do
 * histórico, com os dados do seed (ver apps/api/logins):
 * - multi@nutricao.com: NUTRICIONISTA na Clínica Demo e ADMIN na Clínica Parceira.
 *
 * Cada execução cria um paciente NOVO (CPF único) vinculado às duas clínicas, com
 * uma medida registrada na Clínica Parceira. Assim o cenário "termo não assinado"
 * é sempre real e o teste pode ser repetido.
 */
const EMAIL_MULTI = 'multi@nutricao.com';
const DEMO = 'Clínica Demo';
const PARCEIRA = 'Clínica Parceira';

test.describe.serial('Multi-clínica e consentimento de compartilhamento do histórico', () => {
  const timestamp = Date.now();
  const pacienteNome = `Paciente Compartilhado ${timestamp}`;
  const pacienteCpf = gerarCpfValido(timestamp + 7);

  let pacienteId: string;
  let questionarioDemoId: string;
  let medidaParceiraId: string;
  let tokenDemo: string;
  let page: Page;

  async function criarPaciente(request: APIRequestContext, token: string): Promise<string> {
    const res = await request.post('/api/pacientes', {
      headers: { Authorization: `Bearer ${token}` },
      data: { nome: pacienteNome, cpf: pacienteCpf, whatsapp: '11987654321' },
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).data.id;
  }

  test.beforeAll(async ({ browser, request }) => {
    tokenDemo = await entrarNaClinicaViaApi(request, EMAIL_MULTI, DEMO);
    const tokenParceira = await entrarNaClinicaViaApi(request, EMAIL_MULTI, PARCEIRA);

    // Mesmo CPF nas duas clínicas: a segunda vincula a MESMA identidade global.
    pacienteId = await criarPaciente(request, tokenDemo);
    expect(await criarPaciente(request, tokenParceira)).toBe(pacienteId);

    const medida = await request.post(`/api/prontuario/${pacienteId}/medidas`, {
      headers: { Authorization: `Bearer ${tokenParceira}` },
      data: { pacienteId, data: '2026-11-20', peso: 71.3, altura: 168, observacoes: 'Medida da Parceira' },
    });
    expect(medida.status(), await medida.text()).toBe(201);
    medidaParceiraId = (await medida.json()).data.id;

    const questionarios = await request.get('/api/questionarios', {
      headers: { Authorization: `Bearer ${tokenDemo}` },
    });
    questionarioDemoId = (await questionarios.json()).data.data[0].id;

    page = await browser.newPage();
  });

  test.afterAll(async () => {
    await page.close();
  });

  async function login() {
    await page.goto('/login');
    await page.getByPlaceholder('seu@email.com').fill(EMAIL_MULTI);
    await page.getByPlaceholder('Sua senha').fill('123456');
    await page.getByRole('button', { name: 'Acessar' }).click();
    await expect(page).toHaveURL(/\/selecionar-clinica/, { timeout: 15000 });
  }

  async function escolherClinica(nome: string) {
    await page.locator('main ul > li > button', { hasText: nome }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
    await expect(page.locator('aside').getByText(nome, { exact: true })).toBeVisible();
  }

  async function abrirMedidasDoPaciente() {
    await page.goto(`/pacientes/${pacienteId}`);
    await page.getByRole('button', { name: 'Medidas' }).first().click();
  }

  async function responderQuestionario() {
    await page.goto(`/questionarios/${questionarioDemoId}/pacientes/${pacienteId}/responder`);
    // Espera as perguntas (o estado de carregamento também tem um <h1>).
    await expect(page.locator('article[id^="pergunta-"]').first()).toBeVisible({ timeout: 10000 });

    // Um rascunho salvo pelo autosave após o envio anterior pode ser oferecido: descarta.
    const descartarRascunho = page.getByRole('button', { name: 'Descartar e começar do zero' });
    if (await descartarRascunho.isVisible()) await descartarRascunho.click();

    for (const grupo of await page.locator('article[id^="pergunta-"]').all()) {
      await grupo.locator('label').first().click();
    }
  }

  const termo = () => page.locator('#termo-compartilhamento');
  const opcaoAceitar = () => termo().getByLabel('Sim, autorizo o compartilhamento do meu histórico clínico.');
  const opcaoRecusar = () => termo().getByLabel('Não autorizo o compartilhamento do meu histórico clínico.');

  test('login sempre leva à seleção, que lista apenas as clínicas com vínculo e o perfil de cada uma', async () => {
    await login();

    const clinicas = page.locator('main ul > li > button');
    await expect(clinicas).toHaveCount(2);
    await expect(clinicas.filter({ hasText: DEMO })).toContainText('Nutricionista');
    await expect(clinicas.filter({ hasText: PARCEIRA })).toContainText('Administrador');

    // Sem clínica selecionada, o dashboard não é acessível.
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/selecionar-clinica/);
  });

  test('sem consentimento, a Clínica Demo não vê a medida registrada na Parceira', async () => {
    await escolherClinica(DEMO);
    await abrirMedidasDoPaciente();

    await expect(page.getByText('Nenhuma medida registrada', { exact: false })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(`Registrado em ${PARCEIRA}`)).toHaveCount(0);
  });

  test('trocar de clínica volta à seleção sem deslogar, remove o contexto e exige nova seleção', async () => {
    await page.goto('/dashboard');
    await page.locator('aside').getByRole('button', { name: 'Trocar clínica' }).click();

    await expect(page).toHaveURL(/\/selecionar-clinica/);
    await expect(page.locator('main ul > li > button')).toHaveCount(2);

    const sessao = await page.evaluate(() => JSON.parse(window.localStorage.getItem('nutricao-auth') ?? '{}'));
    expect(sessao.state.accessToken).toBeTruthy(); // continua autenticado
    expect(sessao.state.user).toBeNull(); // contexto da clínica removido

    // Voltar ao dashboard sem escolher é bloqueado.
    await page.goBack();
    await expect(page).toHaveURL(/\/selecionar-clinica/);

    await escolherClinica(PARCEIRA);
    await abrirMedidasDoPaciente();
    // A Parceira é a dona da medida: pode editar.
    await expect(page.getByTitle('Editar medida').first()).toBeVisible({ timeout: 10000 });
  });

  test('sem consentimento, a API também não entrega à Demo a medida da Parceira', async ({ request }) => {
    // tokenDemo pertence a outra sessão (beforeAll), ainda na Clínica Demo.
    const res = await request.get(`/api/prontuario/${pacienteId}/medidas`, {
      headers: { Authorization: `Bearer ${tokenDemo}` },
    });
    expect(res.status()).toBe(200);
    expect((await res.json()).data).toHaveLength(0);
  });

  test('questionário: o termo aparece sem opção marcada e a recusa não bloqueia a conclusão', async () => {
    await responderQuestionario();

    await expect(termo()).toBeVisible();
    await expect(opcaoAceitar()).not.toBeChecked();
    await expect(opcaoRecusar()).not.toBeChecked();

    await opcaoRecusar().check();
    await page.getByRole('button', { name: 'Finalizar Questionário' }).click();
    await expect(page.getByText('Questionário preenchido com sucesso')).toBeVisible({ timeout: 10000 });
  });

  test('após a recusa, o termo aparece novamente no próximo questionário; o aceite é persistido', async () => {
    await responderQuestionario();
    await expect(termo()).toBeVisible();

    await opcaoAceitar().check();
    await page.getByRole('button', { name: 'Finalizar Questionário' }).click();
    await expect(page.getByText('Questionário preenchido com sucesso')).toBeVisible({ timeout: 10000 });
  });

  test('após o aceite, o termo não aparece mais', async () => {
    await responderQuestionario();
    await expect(page.locator('article[id^="pergunta-"]').first()).toBeVisible();
    await expect(termo()).toHaveCount(0);
  });

  test('com consentimento, a Demo consulta a medida da Parceira somente leitura e não consegue excluí-la', async ({ request }) => {
    await login();
    await escolherClinica(DEMO);
    await abrirMedidasDoPaciente();

    await expect(page.getByText(`Registrado em ${PARCEIRA}`).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByTitle('Editar medida')).toHaveCount(0);
    await expect(page.getByTitle('Excluir medida')).toHaveCount(0);

    // O servidor também bloqueia, independentemente da interface.
    const exclusao = await request.delete(`/api/prontuario/medidas/${medidaParceiraId}`, {
      headers: { Authorization: `Bearer ${tokenDemo}` },
    });
    expect(exclusao.status()).toBe(404);
  });
});
