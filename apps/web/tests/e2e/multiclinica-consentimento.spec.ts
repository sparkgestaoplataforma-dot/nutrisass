import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { gerarCpfValido } from './utils/cpf';
import { entrarNaClinicaViaApi } from './utils/api-helpers';

/**
 * Multi-clínica: seleção/troca de clínica, vinculação de paciente existente e termo
 * de compartilhamento do histórico, com os dados do seed de desenvolvimento (`prisma/seed.ts`):
 * - multi@nutricao.com: NUTRICIONISTA na Clínica Demo e ADMIN na Clínica Parceira.
 *
 * Cada execução cria um paciente NOVO (CPF único) na Clínica Demo, vinculado depois à
 * Parceira, com uma medida registrada na Parceira.
 *
 * O link de consentimento chega por e-mail. Sem SMTP, a API em desenvolvimento grava
 * as mensagens em `apps/api/.emails/` (ou em `E2E_EMAILS_DIR`): o teste lê o link de lá.
 */
const EMAIL_MULTI = 'multi@nutricao.com';
const DEMO = 'Clínica Demo';
const PARCEIRA = 'Clínica Parceira';
const PASTA_EMAILS = process.env.E2E_EMAILS_DIR ?? fileURLToPath(new URL('../../../api/.emails', import.meta.url));

/** Link mais recente enviado ao e-mail informado (`/consentimento/...`). */
async function ultimoLinkEnviado(para: string, trecho: string, depoisDe: number): Promise<string> {
  for (let tentativa = 0; tentativa < 20; tentativa++) {
    const arquivos = await readdir(PASTA_EMAILS).catch(() => [] as string[]);
    const recentes = await Promise.all(
      arquivos.map(async (nome) => ({ nome, criado: (await stat(path.join(PASTA_EMAILS, nome))).mtimeMs })),
    );
    for (const { nome } of recentes.filter((a) => a.criado >= depoisDe).sort((a, b) => b.criado - a.criado)) {
      const conteudo = await readFile(path.join(PASTA_EMAILS, nome), 'utf8');
      const link = conteudo.match(new RegExp(`https?://\\S+${trecho}/[A-Za-z0-9_-]+`))?.[0];
      if (conteudo.includes(`Para: ${para}`) && link) return link;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Nenhum e-mail com ${trecho} para ${para} em ${PASTA_EMAILS}`);
}

test.describe.serial('Multi-clínica, vinculação de paciente existente e termo de compartilhamento', () => {
  const timestamp = Date.now();
  const pacienteNome = `Paciente Compartilhado ${timestamp}`;
  const pacienteEmail = `paciente.${timestamp}@e2e.com`;
  const pacienteCpf = gerarCpfValido(timestamp + 7);
  const nascimento = '1991-07-15';

  let pacienteId: string;
  let medidaParceiraId: string;
  let tokenDemo: string;
  let tokenParceira: string;
  let linkRevogacao: string;
  let page: Page;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function medidasVistasPelaDemo(request: APIRequestContext): Promise<number> {
    const res = await request.get(`/api/prontuario/${pacienteId}/medidas`, { headers: auth(tokenDemo) });
    expect(res.status()).toBe(200);
    return (await res.json()).data.length;
  }

  test.beforeAll(async ({ browser, request }) => {
    tokenDemo = await entrarNaClinicaViaApi(request, EMAIL_MULTI, DEMO);
    tokenParceira = await entrarNaClinicaViaApi(request, EMAIL_MULTI, PARCEIRA);

    const res = await request.post('/api/pacientes', {
      headers: auth(tokenDemo),
      data: {
        nome: pacienteNome,
        cpf: pacienteCpf,
        whatsapp: '11987654321',
        email: pacienteEmail,
        dataNascimento: nascimento,
        sexo: 'FEMININO',
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    pacienteId = (await res.json()).data.id;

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

  test('login sempre leva à seleção, que lista apenas as clínicas com vínculo e o perfil de cada uma', async () => {
    await login();

    const clinicas = page.locator('main ul > li > button');
    await expect(clinicas).toHaveCount(2);
    await expect(clinicas.filter({ hasText: DEMO })).toContainText('Nutricionista');
    await expect(clinicas.filter({ hasText: PARCEIRA })).toContainText('Administrador');

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/selecionar-clinica/);
  });

  test('API: CPF existente não é cadastrado de novo e a consulta não revela dados de outra clínica', async ({ request }) => {
    const duplicado = await request.post('/api/pacientes', {
      headers: auth(tokenParceira),
      data: { nome: 'Outro nome', cpf: pacienteCpf, whatsapp: '11911112222' },
    });
    expect(duplicado.status()).toBe(409);
    expect((await duplicado.json()).codigo).toBe('PACIENTE_CPF_CADASTRADO');

    const consulta = await request.post('/api/pacientes/verificar-cpf', {
      headers: auth(tokenParceira),
      data: { cpf: pacienteCpf },
    });
    expect((await consulta.json()).data).toEqual({ situacao: 'CADASTRADO' });
  });

  test('Parceira vincula o paciente existente pelo formulário, sem ver dados da Demo e sem editar sexo/nascimento', async () => {
    await escolherClinica(PARCEIRA);
    await page.goto('/pacientes/novo');

    await page.getByPlaceholder('000.000.000-00').fill(pacienteCpf);
    await expect(page.getByText('Este CPF já está cadastrado no NutriSaaS.')).toBeVisible({ timeout: 10000 });
    // Nenhum dado cadastrado pela Demo é preenchido.
    await expect(page.getByPlaceholder('Nome completo')).toHaveValue('');
    await expect(page.getByPlaceholder('email@exemplo.com')).toHaveValue('');

    await page.getByRole('button', { name: 'Vincular paciente existente' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Vincular Paciente Existente' })).toBeVisible();
    await expect(page.getByPlaceholder('000.000.000-00')).toBeDisabled();
    await expect(page.locator('select[name="sexo"]')).toHaveCount(0);
    await expect(page.locator('input[name="dataNascimento"]')).toHaveCount(0);

    await page.getByPlaceholder('Nome completo').fill(`${pacienteNome} (Parceira)`);
    await page.getByPlaceholder('(00) 00000-0000').fill('11977776666');
    await page.getByRole('button', { name: 'Vincular à minha clínica' }).click();

    await expect(page.getByText('O paciente foi vinculado à sua clínica com os dados informados.')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText('Enviamos ao e-mail do paciente um pedido de autorização')).toBeVisible();
  });

  test('cada clínica mantém a própria ficha: a da Demo não foi alterada pela Parceira', async ({ request }) => {
    const naDemo = await request.get(`/api/pacientes/${pacienteId}`, { headers: auth(tokenDemo) });
    expect((await naDemo.json()).data).toMatchObject({ nome: pacienteNome, email: pacienteEmail });

    const naParceira = await request.get(`/api/pacientes/${pacienteId}`, { headers: auth(tokenParceira) });
    const fichaParceira = (await naParceira.json()).data;
    expect(fichaParceira).toMatchObject({ nome: `${pacienteNome} (Parceira)`, email: null });
    expect(fichaParceira.dataNascimento.slice(0, 10)).toBe(nascimento);

    const medida = await request.post(`/api/prontuario/${pacienteId}/medidas`, {
      headers: auth(tokenParceira),
      data: { pacienteId, data: '2026-11-20', peso: 71.3, altura: 168, observacoes: 'Medida da Parceira' },
    });
    expect(medida.status(), await medida.text()).toBe(201);
    medidaParceiraId = (await medida.json()).data.id;
  });

  test('sem aceite, a Demo não recebe a medida registrada na Parceira', async ({ request }) => {
    expect(await medidasVistasPelaDemo(request)).toBe(0);
  });

  test('o paciente valida a identidade, lê o termo solicitado pela Demo e aceita', async ({ request }) => {
    const inicio = Date.now() - 1000;
    const solicitacao = await request.post(`/api/pacientes/${pacienteId}/compartilhamento/solicitar`, {
      headers: auth(tokenDemo),
    });
    expect(solicitacao.status(), await solicitacao.text()).toBe(201);
    const link = await ultimoLinkEnviado(pacienteEmail, '/consentimento', inicio);

    await page.goto(new URL(link).pathname);
    await expect(page.getByText('Para continuar, confirme seus dados:')).toBeVisible({ timeout: 10000 });
    // Nada sobre a clínica ou o termo antes da verificação de identidade.
    await expect(page.getByText(DEMO)).toHaveCount(0);

    await page.getByPlaceholder('000.000.000-00').fill(pacienteCpf);
    await page.locator('input[type="date"]').fill('2000-01-01');
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByText('Os dados informados não conferem com o cadastro.')).toBeVisible();

    await page.locator('input[type="date"]').fill(nascimento);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByText('todo o seu histórico clínico').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(DEMO).first()).toBeVisible();

    await page.getByRole('button', { name: 'Aceitar e autorizar' }).click();
    await expect(page.getByRole('heading', { name: 'Autorização registrada' })).toBeVisible({ timeout: 10000 });
    linkRevogacao = (await page.getByRole('link', { name: 'revogar autorização' }).getAttribute('href')) ?? '';
    expect(linkRevogacao).toContain('/consentimento/revogar/');

    // O link de decisão é de uso único.
    await page.goto(new URL(link).pathname);
    await expect(page.getByText('Este link é inválido, expirou ou já foi utilizado.')).toBeVisible({ timeout: 10000 });
  });

  test('com o aceite, a Demo consulta a medida da Parceira somente leitura e não consegue excluí-la', async ({ request }) => {
    expect(await medidasVistasPelaDemo(request)).toBe(1);

    await login();
    await escolherClinica(DEMO);
    await page.goto(`/pacientes/${pacienteId}`);
    await page.getByRole('button', { name: 'Medidas' }).first().click();
    await expect(page.getByText(`Registrado em ${PARCEIRA}`).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByTitle('Excluir medida')).toHaveCount(0);

    const exclusao = await request.delete(`/api/prontuario/medidas/${medidaParceiraId}`, { headers: auth(tokenDemo) });
    expect(exclusao.status()).toBe(404);
  });

  test('o aceite concedido à Demo não autoriza a Parceira a ler os registros da Demo', async ({ request }) => {
    const evolucao = await request.post(`/api/prontuario/${pacienteId}/evolucoes`, {
      headers: auth(tokenDemo),
      data: { pacienteId, estadoClinico: 'Evolução registrada na Demo' },
    });
    expect(evolucao.status(), await evolucao.text()).toBe(201);

    const naParceira = await request.get(`/api/prontuario/${pacienteId}/evolucoes`, { headers: auth(tokenParceira) });
    expect((await naParceira.json()).data).toHaveLength(0);
  });

  test('o paciente revoga a autorização e a Demo volta a ver só os próprios registros', async ({ request }) => {
    await page.goto(new URL(linkRevogacao).pathname);
    await expect(page.getByRole('heading', { name: 'Revogar autorização de compartilhamento' })).toBeVisible({
      timeout: 10000,
    });
    await page.getByPlaceholder('000.000.000-00').fill(pacienteCpf);
    await page.locator('input[type="date"]').fill(nascimento);
    await page.getByRole('button', { name: 'Revogar autorização' }).click();
    await expect(page.getByRole('heading', { name: 'Autorização revogada' })).toBeVisible({ timeout: 10000 });

    expect(await medidasVistasPelaDemo(request)).toBe(0);
  });

  test('o questionário não exibe nem registra termo de compartilhamento', async ({ request }) => {
    const questionarios = await request.get('/api/questionarios', { headers: auth(tokenDemo) });
    const questionarioId = (await questionarios.json()).data.data[0].id;

    await page.goto(`/questionarios/${questionarioId}/pacientes/${pacienteId}/responder`);
    await expect(page.locator('article[id^="pergunta-"]').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#termo-compartilhamento')).toHaveCount(0);

    const descartarRascunho = page.getByRole('button', { name: 'Descartar e começar do zero' });
    if (await descartarRascunho.isVisible()) await descartarRascunho.click();
    for (const grupo of await page.locator('article[id^="pergunta-"]').all()) {
      await grupo.locator('label').first().click();
    }
    await page.getByRole('button', { name: 'Finalizar Questionário' }).click();
    await expect(page.getByText('Questionário preenchido com sucesso')).toBeVisible({ timeout: 10000 });

    // Responder o questionário não concede acesso ao histórico.
    expect(await medidasVistasPelaDemo(request)).toBe(0);
  });

  test('trocar de clínica volta à seleção sem deslogar e remove o contexto', async () => {
    await page.goto('/dashboard');
    await page.locator('aside').getByRole('button', { name: 'Trocar clínica' }).click();

    await expect(page).toHaveURL(/\/selecionar-clinica/);
    const sessao = await page.evaluate(() => JSON.parse(window.localStorage.getItem('nutricao-auth') ?? '{}'));
    expect(sessao.state.accessToken).toBeTruthy();
    expect(sessao.state.user).toBeNull();

    // Voltar ao dashboard sem escolher uma clínica é bloqueado.
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/selecionar-clinica/);
  });
});
