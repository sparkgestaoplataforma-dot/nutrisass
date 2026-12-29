import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { ClinicalRoute } from './ClinicalRoute';
import { ClinicaSelecionadaRoute } from './ClinicaSelecionadaRoute';
import { SelecionarClinicaPage } from '@/pages/SelecionarClinica/SelecionarClinicaPage';
import { LimiteDeErro } from '@/components/Loading/LimiteDeErro';
import { DashboardLayout } from '@/components/DashboardLayout/DashboardLayout';
import { LoginPage } from '@/pages/Login/LoginPage';
import { LandingPage } from '@/pages/Landing/LandingPage';
import { DashboardPage } from '@/pages/Dashboard/DashboardPage';
import { AgendaPage } from '@/pages/Agenda/AgendaPage';
import { PacientesPage } from '@/pages/Pacientes/Listagem/PacientesPage';
import { PacienteFormPage } from '@/pages/Pacientes/Cadastro/PacienteFormPage';
import { ProntuarioPage } from '@/pages/Pacientes/Prontuario/ProntuarioPage';
import { ConfigPage } from '@/pages/Configuracoes/ConfigPage';
import { RelatoriosPage } from '@/pages/Relatorios/RelatoriosPage';
import { ExamesPage } from '@/pages/Exames/ExamesPage';
import { AlimentosPage } from '@/pages/Alimentos/AlimentosPage';
import { PlanoAlimentarPdfPage } from '@/pages/Pacientes/Prontuario/PlanoAlimentarPdfPage';
import { OnboardingPage } from '@/pages/Onboarding/OnboardingPage';
import { EsqueciSenhaPage } from '@/pages/RedefinirSenha/EsqueciSenhaPage';
import { RedefinirSenhaPage } from '@/pages/RedefinirSenha/RedefinirSenhaPage';
import { ResponderQuestionarioPage } from '@/pages/Questionario/Responder/ResponderQuestionarioPage';
import { AvaliacaoDetalhesPage } from '@/pages/Pacientes/AvaliacaoDetalhes/AvaliacaoDetalhesPage';
import { ComparativoPage } from '@/pages/Pacientes/Comparativo/ComparativoPage';
import { ConsentimentoPage } from '@/pages/Consentimento/ConsentimentoPage';
import { RevogarConsentimentoPage } from '@/pages/Consentimento/RevogarConsentimentoPage';

/**
 * Painel do operador da plataforma (regra 05 §5): bundle à parte. Nunca importe nada de
 * `pages/Backoffice` estaticamente aqui, senão ele entra no chunk principal.
 */
const BackofficeApp = lazy(() =>
  import('@/pages/Backoffice/BackofficeApp').then((m) => ({ default: m.BackofficeApp })),
);

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Landing page pública */}
        <Route path="/" element={<LandingPage />} />

        {/* Rotas públicas */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/cadastro" element={<OnboardingPage />} />
        <Route path="/esqueci-senha" element={<EsqueciSenhaPage />} />
        <Route
          path="/questionarios/:questionarioId/pacientes/:pacienteId/responder"
          element={<ResponderQuestionarioPage />}
        />
        {/* Termo de compartilhamento do histórico (paciente, sem login) */}
        <Route path="/consentimento/revogar/:token" element={<RevogarConsentimentoPage />} />
        <Route path="/consentimento/:token" element={<ConsentimentoPage />} />
        {/* Link de redefinição de senha enviado por e-mail (token de uso único) */}
        <Route path="/redefinir-senha/:token" element={<RedefinirSenhaPage />} />
        <Route
          path="/redefinir-senha"
          element={<Navigate to="/esqueci-senha" replace />}
        />

        {/* Rotas protegidas: exigem autenticação */}
        <Route element={<ProtectedRoute />}>
          {/* Sempre exibida após o login, mesmo com uma única clínica */}
          <Route path="/selecionar-clinica" element={<SelecionarClinicaPage />} />

          {/* Exigem clínica ativa selecionada */}
          <Route element={<ClinicaSelecionadaRoute />}>
            <Route element={<ClinicalRoute />}>
              <Route path="/pacientes/:pacienteId/planos/:id/pdf" element={<PlanoAlimentarPdfPage />} />
            </Route>
            <Route element={<DashboardLayout />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/agenda" element={<AgendaPage />} />
              <Route path="/pacientes" element={<PacientesPage />} />
              <Route path="/pacientes/novo" element={<PacienteFormPage />} />
              <Route path="/pacientes/:id" element={<ProntuarioPage />} />
              <Route path="/pacientes/:id/editar" element={<PacienteFormPage />} />
              <Route path="/exames" element={<ExamesPage />} />
              <Route path="/alimentos" element={<AlimentosPage />} />
              <Route path="/relatorios" element={<RelatoriosPage />} />
              <Route path="/configuracoes" element={<ConfigPage />} />

              {/* Rotas exclusivamente clínicas */}
              <Route element={<ClinicalRoute />}>
                <Route path="/pacientes/:pacienteId/comparativo" element={<ComparativoPage />} />
                <Route
                  path="/avaliacoes/:avaliacaoId/:pacienteId"
                  element={<AvaliacaoDetalhesPage />}
                />
              </Route>
            </Route>
          </Route>
        </Route>

        {/* Painel do operador: sessão própria, sem relação com as rotas protegidas das clínicas */}
        <Route
          path="/backoffice/*"
          element={
            <LimiteDeErro mensagem="Não foi possível carregar o painel. Recarregue a página.">
              <Suspense fallback={<p role="status">Carregando...</p>}>
                <BackofficeApp />
              </Suspense>
            </LimiteDeErro>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
