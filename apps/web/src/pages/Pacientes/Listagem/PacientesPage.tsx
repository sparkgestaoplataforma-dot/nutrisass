import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  PlusSignIcon,
  PencilEdit01Icon,
  Delete02Icon,
  CheckListIcon,
  UserRemove01Icon,
} from "@hugeicons/core-free-icons";
import {
  listarPacientes,
  listarPacientesInativos,
  excluirPaciente,
  obterPreviaAnonimizacao,
  anonimizarPaciente,
} from "@/services/pacientes";
import { mensagemErroApi } from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";
import { ehPerfilClinico } from "@nutricao/shared";
import { useAuthStore } from "@/stores/authStore";
import { useIsAutonomo } from "@/hooks/useIsAutonomo";
import { podeExcluirPaciente } from "./permissoesPacientes";
import { QuestionarioSelectorModal } from "@/components/QuestionarioSelectorModal/QuestionarioSelectorModal";
import { DeleteConfirmModal } from "@/components/DeleteConfirmModal/DeleteConfirmModal";
import { Skeleton } from "@/components/Loading/Skeleton";
import {
  descricaoConfirmacaoAnonimizacao,
  podeAnonimizarPaciente,
} from "./anonimizacaoPaciente";
import styles from "./PacientesPage.module.scss";

type PacienteSelecionado = {
  id: string;
  nome: string;
};

type AnonimizacaoPendente = PacienteSelecionado & { agendamentosFuturos: number };

export function PacientesPage() {
  const [busca, setBusca] = useState("");
  const [exibindoExcluidos, setExibindoExcluidos] = useState(false);
  const [modalQuestionariosAberto, setModalQuestionariosAberto] =
    useState(false);
  const [pacienteSelecionado, setPacienteSelecionado] =
    useState<PacienteSelecionado | null>(null);
  const [pacienteIdExcluir, setPacienteIdExcluir] = useState<string | null>(
    null,
  );
  const [isExcluirModalOpen, setIsExcluirModalOpen] = useState(false);
  const [anonimizacao, setAnonimizacao] = useState<AnonimizacaoPendente | null>(null);
  const [erroAnonimizacao, setErroAnonimizacao] = useState<string | null>(null);
  const buscaDebounced = useDebounce(busca);
  const isDebouncing = busca !== buscaDebounced;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);

  const perfil = (user?.perfil || "").toUpperCase();
  const podeCadastrarDefault = ehPerfilClinico(perfil);
  const isSecretaria = perfil === "SECRETARIA";
  const isAutonomo = useIsAutonomo();
  const exibirExcluir = podeExcluirPaciente(perfil, isAutonomo);

  const podeAnonimizar = podeAnonimizarPaciente(user);

  // "Excluídos" (vínculo encerrado) só para quem pode anonimizar: é onde a clínica atende
  // o pedido de eliminação de quem já não é mais paciente dela (SAASN-195).
  const listandoExcluidos = podeAnonimizar && exibindoExcluidos;

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["pacientes", listandoExcluidos ? "excluidos" : "ativos", buscaDebounced],
    queryFn: () =>
      listandoExcluidos
        ? listarPacientesInativos(buscaDebounced || undefined)
        : listarPacientes(buscaDebounced || undefined),
  });

  const isSearching = isDebouncing || isLoading || isFetching;

  const excluirMutation = useMutation({
    mutationFn: (id: string) => excluirPaciente(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pacientes"] });
      setIsExcluirModalOpen(false);
      setPacienteIdExcluir(null);
    },
  });

  // Anonimização (LGPD — SAASN-195): a prévia diz quantos agendamentos futuros serão
  // apagados junto, para o aviso do diálogo de confirmação.
  const previaAnonimizacaoMutation = useMutation({
    mutationFn: (paciente: PacienteSelecionado) => obterPreviaAnonimizacao(paciente.id),
    onMutate: () => setErroAnonimizacao(null),
    onSuccess: ({ agendamentosFuturos }, paciente) => setAnonimizacao({ ...paciente, agendamentosFuturos }),
    onError: (error) =>
      setErroAnonimizacao(mensagemErroApi(error, "Erro ao preparar a anonimização do paciente")),
  });

  const anonimizarMutation = useMutation({
    mutationFn: (id: string) => anonimizarPaciente(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pacientes"] });
      queryClient.invalidateQueries({ queryKey: ["agenda"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setAnonimizacao(null);
    },
    onError: (error) => {
      setAnonimizacao(null);
      setErroAnonimizacao(mensagemErroApi(error, "Erro ao anonimizar o paciente"));
    },
  });

  function handleAnonimizar(paciente: PacienteSelecionado) {
    previaAnonimizacaoMutation.mutate(paciente);
  }

  function handleConfirmAnonimizar() {
    if (anonimizacao) anonimizarMutation.mutate(anonimizacao.id);
  }

  function handleCancelAnonimizar() {
    setAnonimizacao(null);
  }

  function handleDelete(paciente: PacienteSelecionado) {
    setPacienteIdExcluir(paciente.id);
    setPacienteSelecionado(paciente);
    setIsExcluirModalOpen(true);
  }

  function handleConfirmDelete() {
    if (pacienteIdExcluir) {
      excluirMutation.mutate(pacienteIdExcluir);
    }
  }

  function handleCancelDelete() {
    setIsExcluirModalOpen(false);
    setPacienteIdExcluir(null);
  }

  function handleAbrirQuestionarios(paciente: PacienteSelecionado) {
    setPacienteSelecionado(paciente);
    setModalQuestionariosAberto(true);
  }

  function handleFecharModalQuestionarios() {
    setModalQuestionariosAberto(false);
    setPacienteSelecionado(null);
  }

  const pacientes = data?.data || [];

  return (
    <div>
      <div className={styles.header}>
        <input
          type="text"
          className={styles.searchBox}
          placeholder="Buscar por nome, e-mail ou telefone..."
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        {podeAnonimizar && (
          <div className={styles.filtroSituacao} role="group" aria-label="Situação do paciente">
            <button
              type="button"
              className={!exibindoExcluidos ? styles.filtroAtivo : undefined}
              aria-pressed={!exibindoExcluidos}
              onClick={() => setExibindoExcluidos(false)}
            >
              Ativos
            </button>
            <button
              type="button"
              className={exibindoExcluidos ? styles.filtroAtivo : undefined}
              aria-pressed={exibindoExcluidos}
              onClick={() => setExibindoExcluidos(true)}
            >
              Excluídos
            </button>
          </div>
        )}
        <button
          className={styles.novoBtn}
          onClick={() => navigate("/pacientes/novo")}
        >
          <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} /> Novo
          Paciente
        </button>
      </div>

      {erroAnonimizacao && (
        <div className={styles.erro} role="alert">
          {erroAnonimizacao}
        </div>
      )}

      <div className={styles.container}>
        {isSearching ? (
          <div className={styles.desktopTable}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>E-mail</th>
                  <th>Telefone</th>
                  <th>Convênio</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td>
                      <Skeleton width={i % 2 === 0 ? "160px" : "120px"} height={16} borderRadius={4} />
                    </td>
                    <td>
                      <Skeleton width={i % 2 === 0 ? "180px" : "140px"} height={16} borderRadius={4} />
                    </td>
                    <td>
                      <Skeleton width="110px" height={16} borderRadius={4} />
                    </td>
                    <td>
                      <Skeleton width="90px" height={16} borderRadius={4} />
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <Skeleton width={28} height={28} borderRadius={6} />
                        <Skeleton width={28} height={28} borderRadius={6} />
                        <Skeleton width={28} height={28} borderRadius={6} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : pacientes.length === 0 ? (
          <div className={styles.empty}>
            {listandoExcluidos ? "Nenhum paciente excluído encontrado." : "Nenhum paciente encontrado."}
          </div>
        ) : (
          <>
            <div className={styles.desktopTable}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>E-mail</th>
                    <th>Telefone</th>
                    <th>Convênio</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {pacientes.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {listandoExcluidos ? (
                          p.nome
                        ) : (
                          <span
                            className={styles.nomeLink}
                            onClick={() => navigate(`/pacientes/${p.id}`)}
                          >
                            {p.nome}
                          </span>
                        )}
                      </td>
                      <td>{p.email || "-"}</td>
                      <td>{p.telefone || "-"}</td>
                      <td>{p.convenio?.nome || "Particular"}</td>
                      <td>
                        <div className={styles.actions}>
                          {!listandoExcluidos && (
                            <>
                              <button
                                className={`${styles.actionBtn} ${styles.shortcutBtn}`}
                                onClick={() =>
                                  handleAbrirQuestionarios({ id: p.id, nome: p.nome })
                                }
                                title="Aplicar questionário"
                              >
                                <HugeiconsIcon
                                  icon={CheckListIcon}
                                  size={14}
                                  strokeWidth={2}
                                />
                                {/* Questionários */}
                              </button>
                              <button
                                className={styles.actionBtn}
                                onClick={() => navigate(`/pacientes/${p.id}/editar`)}
                                title="Editar"
                              >
                                <HugeiconsIcon
                                  icon={PencilEdit01Icon}
                                  size={16}
                                  strokeWidth={2}
                                />
                              </button>
                            </>
                          )}
                          {podeAnonimizar && (
                            <button
                              className={`${styles.actionBtn} ${styles.danger}`}
                              onClick={() => handleAnonimizar({ id: p.id, nome: p.nome })}
                              disabled={previaAnonimizacaoMutation.isPending}
                              title="Anonimizar ficha (pedido do titular — LGPD)"
                            >
                              <HugeiconsIcon
                                icon={UserRemove01Icon}
                                size={16}
                                strokeWidth={2}
                              />
                            </button>
                          )}
                          {!listandoExcluidos && exibirExcluir && (
                            <>
                              <button
                                className={`${styles.actionBtn} ${styles.danger}`}
                                onClick={() => handleDelete({ id: p.id, nome: p.nome })}
                                title="Excluir"
                              >
                                <HugeiconsIcon
                                  icon={Delete02Icon}
                                  size={16}
                                  strokeWidth={2}
                                />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className={styles.mobileCards}>
              {pacientes.map((p) => (
                <div key={p.id} className={styles.mobileCard}>
                  <div className={styles.cardHeader}>
                    {listandoExcluidos ? (
                      p.nome
                    ) : (
                      <span
                        className={styles.nomeLink}
                        onClick={() => navigate(`/pacientes/${p.id}`)}
                      >
                        {p.nome}
                      </span>
                    )}
                  </div>
                  <div className={styles.cardBody}>
                    <div className={styles.cardInfo}>
                      <strong>E-mail:</strong> {p.email || "-"}
                    </div>
                    <div className={styles.cardInfo}>
                      <strong>Telefone:</strong> {p.telefone || "-"}
                    </div>
                    <div className={styles.cardInfo}>
                      <strong>Convênio:</strong> {p.convenio?.nome || "Particular"}
                    </div>
                  </div>
                  <div className={styles.cardActions}>
                    {!listandoExcluidos && (
                      <>
                        <button
                          className={`${styles.actionBtn} ${styles.shortcutBtn}`}
                          onClick={() =>
                            handleAbrirQuestionarios({ id: p.id, nome: p.nome })
                          }
                          title="Aplicar questionário"
                        >
                          <HugeiconsIcon
                            icon={CheckListIcon}
                            size={14}
                            strokeWidth={2}
                          />
                        </button>
                        <button
                          className={styles.actionBtn}
                          onClick={() => navigate(`/pacientes/${p.id}/editar`)}
                          title="Editar"
                        >
                          <HugeiconsIcon
                            icon={PencilEdit01Icon}
                            size={16}
                            strokeWidth={2}
                          />
                        </button>
                      </>
                    )}
                    {podeAnonimizar && (
                      <button
                        className={`${styles.actionBtn} ${styles.danger}`}
                        onClick={() => handleAnonimizar({ id: p.id, nome: p.nome })}
                        disabled={previaAnonimizacaoMutation.isPending}
                        title="Anonimizar ficha (pedido do titular — LGPD)"
                      >
                        <HugeiconsIcon
                          icon={UserRemove01Icon}
                          size={16}
                          strokeWidth={2}
                        />
                      </button>
                    )}
                    {!listandoExcluidos && exibirExcluir && (
                      <>
                        <button
                          className={`${styles.actionBtn} ${styles.danger}`}
                          onClick={() => handleDelete({ id: p.id, nome: p.nome })}
                          title="Excluir"
                        >
                          <HugeiconsIcon
                            icon={Delete02Icon}
                            size={16}
                            strokeWidth={2}
                          />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <DeleteConfirmModal
        isOpen={isExcluirModalOpen}
        onClose={handleCancelDelete}
        onConfirm={handleConfirmDelete}
        title="Excluir paciente"
        description={`Tem certeza que deseja excluir o paciente ${pacienteSelecionado?.nome}? Essa ação não poderá ser desfeita.`}
        isPending={excluirMutation.isPending}
      />

      <DeleteConfirmModal
        isOpen={anonimizacao !== null}
        onClose={handleCancelAnonimizar}
        onConfirm={handleConfirmAnonimizar}
        title="Anonimizar ficha do paciente"
        description={
          anonimizacao
            ? descricaoConfirmacaoAnonimizacao(anonimizacao.nome, anonimizacao.agendamentosFuturos)
            : ""
        }
        confirmText="Anonimizar"
        isPending={anonimizarMutation.isPending}
      />

      <QuestionarioSelectorModal
        open={modalQuestionariosAberto}
        paciente={pacienteSelecionado}
        onClose={handleFecharModalQuestionarios}
        podeCadastrarDefault={podeCadastrarDefault}
        isSecretaria={isSecretaria}
      />
    </div>
  );
}
