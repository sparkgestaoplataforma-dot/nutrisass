import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  PlusSignIcon,
  PencilEdit01Icon,
  Delete02Icon,
  CheckListIcon,
} from "@hugeicons/core-free-icons";
import { listarPacientes, excluirPaciente } from "@/services/pacientes";
import { useDebounce } from "@/hooks/useDebounce";
import { ehPerfilClinico } from "@nutricao/shared";
import { useAuthStore } from "@/stores/authStore";
import { useIsAutonomo } from "@/hooks/useIsAutonomo";
import { podeExcluirPaciente } from "./permissoesPacientes";
import { QuestionarioSelectorModal } from "@/components/QuestionarioSelectorModal/QuestionarioSelectorModal";
import { DeleteConfirmModal } from "@/components/DeleteConfirmModal/DeleteConfirmModal";
import { Skeleton } from "@/components/Loading/Skeleton";
import styles from "./PacientesPage.module.scss";

type PacienteSelecionado = {
  id: string;
  nome: string;
};

export function PacientesPage() {
  const [busca, setBusca] = useState("");
  const [modalQuestionariosAberto, setModalQuestionariosAberto] =
    useState(false);
  const [pacienteSelecionado, setPacienteSelecionado] =
    useState<PacienteSelecionado | null>(null);
  const [pacienteIdExcluir, setPacienteIdExcluir] = useState<string | null>(
    null,
  );
  const [isExcluirModalOpen, setIsExcluirModalOpen] = useState(false);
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

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["pacientes", buscaDebounced],
    queryFn: () => listarPacientes(buscaDebounced || undefined),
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
        <button
          className={styles.novoBtn}
          onClick={() => navigate("/pacientes/novo")}
        >
          <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} /> Novo
          Paciente
        </button>
      </div>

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
          <div className={styles.empty}>Nenhum paciente encontrado.</div>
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
                        <span
                          className={styles.nomeLink}
                          onClick={() => navigate(`/pacientes/${p.id}`)}
                        >
                          {p.nome}
                        </span>
                      </td>
                      <td>{p.email || "-"}</td>
                      <td>{p.telefone || "-"}</td>
                      <td>{p.convenio?.nome || "Particular"}</td>
                      <td>
                        <div className={styles.actions}>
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
                          {exibirExcluir && (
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
                    <span
                      className={styles.nomeLink}
                      onClick={() => navigate(`/pacientes/${p.id}`)}
                    >
                      {p.nome}
                    </span>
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
                    {exibirExcluir && (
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
