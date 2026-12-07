import { APIRequestContext } from '@playwright/test';

/** Login do administrador do seed na clínica informada (ou na primeira disponível). */
export async function loginAndGetToken(
  request: APIRequestContext,
  nomeClinica?: string,
): Promise<string> {
  return entrarNaClinicaViaApi(request, 'admin@nutricao.com', nomeClinica);
}

/**
 * Login (sessão sem clínica) + seleção da clínica informada (ou da primeira
 * disponível). Devolve o access token já no contexto da clínica.
 */
export async function entrarNaClinicaViaApi(
  request: APIRequestContext,
  email: string,
  nomeClinica?: string,
): Promise<string> {
  const response = await request.post('/api/auth/login', {
    data: {
      email,
      senha: '123456',
    }
  });
  if (!response.ok()) {
    const errorBody = await response.text();
    throw new Error(`Failed to login in E2E setup. Status: ${response.status()}, Body: ${errorBody}`);
  }
  const tokenSessao: string = (await response.json()).data.accessToken;

  const clinicasRes = await request.get('/api/auth/clinicas', {
    headers: { Authorization: `Bearer ${tokenSessao}` },
  });
  const { clinicas } = (await clinicasRes.json()).data as { clinicas: Array<{ clinicaId: string; nome: string }> };
  const clinica = nomeClinica ? clinicas.find((c) => c.nome === nomeClinica) : clinicas[0];
  if (!clinica) throw new Error(`Clínica não disponível para o usuário E2E: ${nomeClinica ?? '(primeira)'}`);

  const selecao = await request.post('/api/auth/selecionar-clinica', {
    headers: { Authorization: `Bearer ${tokenSessao}` },
    data: { clinicaId: clinica.clinicaId },
  });
  if (!selecao.ok()) throw new Error(`Falha ao selecionar a clínica no E2E: ${selecao.status()}`);
  return (await selecao.json()).data.accessToken;
}

export async function getPrimeiroQuestionario(request: APIRequestContext, token: string) {
  const response = await request.get('/api/questionarios', {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok()) {
    throw new Error(`Failed to fetch questionarios: ${response.status()}`);
  }
  const res = await response.json();
  const questionarios = res.data?.data;
  if (!questionarios || questionarios.length === 0) {
    throw new Error('Nenhum questionário encontrado no banco de dados para o E2E');
  }
  return questionarios[0];
}

export async function getPrimeiroPaciente(request: APIRequestContext, token: string) {
  const response = await request.get('/api/pacientes', {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok()) {
    throw new Error(`Failed to fetch pacientes: ${response.status()}`);
  }
  const res = await response.json();
  const pacientes = res.data?.data;
  if (!pacientes || pacientes.length === 0) {
    // Autocriar paciente caso a base tenha sido resetada mas não populada
    const createRes = await request.post('/api/pacientes', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        nome: `Paciente Mock E2E ${Date.now()}`,
        email: `mock-${Date.now()}@teste.com`,
        cpf: '52998224725',
        whatsapp: '11987654321',
      }
    });
    if (!createRes.ok()) throw new Error('Falha ao autocriar paciente para DB vazio');
    const created = await createRes.json();
    return created.data;
  }
  return pacientes[0];
}

export async function setupE2EMockData(request: APIRequestContext) {
  const token = await loginAndGetToken(request);
  const questionario = await getPrimeiroQuestionario(request, token);
  const paciente = await getPrimeiroPaciente(request, token);
  
  return {
    token,
    questionario,
    paciente
  };
}
