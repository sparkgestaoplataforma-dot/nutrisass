import { useState, useEffect, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Controller, useForm } from "react-hook-form";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { CODIGOS_ERRO, cpfValido, type ApiResponse, type SolicitacaoConsentimentoResponse } from "@nutricao/shared";
import {
  getPacientePorId,
  criarPaciente,
  editarPaciente,
  verificarCpfPaciente,
  vincularPacienteExistente,
  type Paciente,
} from "@/services/pacientes";
import { mensagemErroApi } from "@/services/api";
import { listarConvenios } from "@/services/convenios";
import { buscarEnderecoPorCep } from "@/services/cep";
import styles from "./PacienteFormPage.module.scss";
import { PatternFormat } from "react-number-format";
import { obterMascaraTelefone } from "@/utils/phone";
import {
  FORMULARIO_VAZIO,
  validarFormularioPaciente,
  type FormularioPaciente,
  type ModoFormulario,
  type PayloadFormulario,
} from "./formularioPaciente";
import { IdentidadeGlobalSection } from "./components/IdentidadeGlobalSection";
import {
  CompartilhamentoHistoricoSection,
  mensagemSolicitacao,
} from "./components/CompartilhamentoHistoricoSection";

function ehCpfJaCadastrado(error: unknown): boolean {
  return (
    isAxiosError<ApiResponse>(error) &&
    error.response?.status === 409 &&
    error.response.data?.codigo === CODIGOS_ERRO.PACIENTE_CPF_CADASTRADO
  );
}

function paraFormulario(paciente: Paciente): FormularioPaciente {
  return {
    nome: paciente.nome || "",
    email: paciente.email || "",
    telefone: paciente.telefone || "",
    whatsapp: paciente.whatsapp || "",
    sexo: paciente.sexo || "",
    dataNascimento: paciente.dataNascimento ? paciente.dataNascimento.split("T")[0] : "",
    identidade: paciente.identidade || "",
    ufIdentidade: paciente.ufIdentidade || "",
    orgaoExpedidor: paciente.orgaoExpedidor || "",
    cpf: paciente.cpf || "",
    cep: paciente.cep || "",
    endereco: paciente.endereco || "",
    bairro: paciente.bairro || "",
    municipio: paciente.municipio || "",
    uf: paciente.uf || "",
    profissao: paciente.profissao || "",
    escolaridade: paciente.escolaridade || "",
    nomeMae: paciente.nomeMae || "",
    convenioId: paciente.convenioId || "",
    numeroCarteira: paciente.numeroCarteira || "",
    validadeCarteira: paciente.validadeCarteira ? paciente.validadeCarteira.split("T")[0] : "",
  };
}

export function PacienteFormPage() {
  const { id } = useParams();
  const isEditing = !!id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Cadastro: `novo` até o usuário optar por vincular um CPF já existente.
  const [vinculando, setVinculando] = useState(false);
  const modo: ModoFormulario = isEditing ? "edicao" : vinculando ? "vinculo" : "novo";
  const [vinculado, setVinculado] = useState<{ pacienteId: string; consentimento: SolicitacaoConsentimentoResponse } | null>(null);

  const { data: convenios } = useQuery({
    queryKey: ["convenios-select"],
    queryFn: () => listarConvenios(),
  });

  const { data: pacienteData } = useQuery({
    queryKey: ["paciente", id],
    queryFn: () => getPacientePorId(id!),
    enabled: isEditing,
  });

  const [carregandoCep, setCarregandoCep] = useState(false);
  const [erroCep, setErroCep] = useState<string | null>(null);
  const ultimoCepConsultado = useRef<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    control,
    setValue,
    setError,
    clearErrors,
    watch,
    formState: { errors },
  } = useForm<FormularioPaciente>({ defaultValues: FORMULARIO_VAZIO });

  // Identificação do CPF (somente no cadastro): a API informa apenas a situação.
  const cpfDigitado = (watch("cpf") || "").replace(/\D/g, "");
  const cpfCompleto = !isEditing && cpfDigitado.length === 11 && cpfValido(cpfDigitado);
  const { data: situacaoCpf, isFetching: verificandoCpf } = useQuery({
    queryKey: ["paciente-situacao-cpf", cpfDigitado],
    queryFn: () => verificarCpfPaciente(cpfDigitado),
    enabled: cpfCompleto,
    staleTime: 0,
    gcTime: 0,
  });
  const situacaoAtual = cpfCompleto ? situacaoCpf : undefined;

  // Trocar o CPF desfaz a opção de vincular.
  useEffect(() => {
    if (situacaoAtual !== "CADASTRADO") setVinculando(false);
  }, [situacaoAtual]);

  useEffect(() => {
    if (pacienteData) {
      if (pacienteData.cep) {
        ultimoCepConsultado.current = pacienteData.cep.replace(/\D/g, "");
      }
      reset(paraFormulario(pacienteData));
    }
  }, [pacienteData, reset]);

  async function handleCepChange(rawCep: string) {
    const cleanCep = (rawCep || "").replace(/\D/g, "");

    if (cleanCep.length === 8) {
      if (cleanCep === ultimoCepConsultado.current) return;
      ultimoCepConsultado.current = cleanCep;
      setCarregandoCep(true);
      setErroCep(null);

      try {
        const dados = await buscarEnderecoPorCep(cleanCep);
        if (dados) {
          setValue("endereco", dados.logradouro, { shouldValidate: true, shouldDirty: true });
          setValue("bairro", dados.bairro, { shouldValidate: true, shouldDirty: true });
          setValue("municipio", dados.municipio, { shouldValidate: true, shouldDirty: true });
          setValue("uf", dados.uf, { shouldValidate: true, shouldDirty: true });
          setErroCep(null);
        } else {
          ultimoCepConsultado.current = null;
          setErroCep("CEP não encontrado");
        }
      } catch {
        ultimoCepConsultado.current = null;
        setErroCep("Erro ao buscar CEP");
      } finally {
        setCarregandoCep(false);
      }
    } else {
      if (cleanCep.length === 0) {
        ultimoCepConsultado.current = null;
      }
      setErroCep(null);
    }
  }

  const mutation = useMutation({
    mutationFn: async (payload: PayloadFormulario) => {
      switch (payload.modo) {
        case "edicao":
          await editarPaciente(id!, payload.dados);
          return null;
        case "vinculo":
          return vincularPacienteExistente(payload.dados);
        case "novo":
          await criarPaciente(payload.dados);
          return null;
      }
    },
    onSuccess: (vinculacao) => {
      queryClient.invalidateQueries({ queryKey: ["pacientes"] });
      if (vinculacao) {
        setVinculado({ pacienteId: vinculacao.paciente.id, consentimento: vinculacao.consentimento });
        return;
      }
      navigate("/pacientes");
    },
    onError: (error) => {
      // CPF cadastrado por outra clínica entre a consulta e o envio: oferece a vinculação.
      if (ehCpfJaCadastrado(error)) {
        queryClient.invalidateQueries({ queryKey: ["paciente-situacao-cpf", cpfDigitado] });
      }
    },
  });

  function enviar(valores: FormularioPaciente) {
    clearErrors();
    const resultado = validarFormularioPaciente(modo, valores);
    if (!resultado.ok) {
      for (const { campo, mensagem } of resultado.erros) setError(campo, { message: mensagem });
      return;
    }
    mutation.mutate(resultado.payload);
  }

  // CPF de outra identidade: o cadastro de paciente novo fica bloqueado.
  const cadastroBloqueado = modo === "novo" && (situacaoAtual === "CADASTRADO" || situacaoAtual === "JA_VINCULADO");
  const titulo = isEditing ? "Editar Paciente" : vinculando ? "Vincular Paciente Existente" : "Novo Paciente";

  if (vinculado) {
    const mensagem = mensagemSolicitacao(vinculado.consentimento);
    return (
      <div>
        <div className={styles.header}>
          <h2>Paciente vinculado</h2>
        </div>
        <div className={styles.card}>
          <div className={styles.avisoSucesso}>O paciente foi vinculado à sua clínica com os dados informados.</div>
          {mensagem && <p className={styles.nota}>{mensagem}</p>}
          <div className={styles.footer}>
            <button type="button" className={styles.cancelBtn} onClick={() => navigate("/pacientes")}>
              Ir para pacientes
            </button>
            <button type="button" className={styles.submitBtn} onClick={() => navigate(`/pacientes/${vinculado.pacienteId}`)}>
              Abrir prontuário
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className={styles.header}>
        <h2>{titulo}</h2>
        <button
          className={styles.voltarBtn}
          onClick={() => navigate("/pacientes")}
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} size={18} strokeWidth={1.8} />{" "}
          Voltar
        </button>
      </div>

      <div className={styles.card}>
        {mutation.error && !ehCpfJaCadastrado(mutation.error) && (
          <div className={styles.apiError}>
            {mensagemErroApi(mutation.error, "Erro ao salvar")}
          </div>
        )}

        <form onSubmit={handleSubmit(enviar)}>
          <div className={styles.section}>
            <h3>Dados Pessoais</h3>
            <div className={styles.grid}>
              <div className={styles.field}>
                <label>Nome *</label>
                <input {...register("nome")} placeholder="Nome completo" />
                {errors.nome?.message && (
                  <span className={styles.error}>{String(errors.nome.message)}</span>
                )}
              </div>
              <div className={styles.field}>
                <label>E-mail</label>
                <input
                  type="email"
                  {...register("email")}
                  placeholder="email@exemplo.com"
                />
                {errors.email?.message && (
                  <span className={styles.error}>{String(errors.email.message)}</span>
                )}
              </div>
              <div className={styles.field}>
                <label>Telefone</label>
                <Controller
                  control={control}
                  name="telefone"
                  render={({ field }) => (
                    <PatternFormat
                      value={field.value || ""}
                      onValueChange={(values) => {
                        field.onChange(values.value);
                      }}
                      placeholder="(00) 0000-0000"
                      format={obterMascaraTelefone(field.value || "")}
                      onBlur={field.onBlur}
                    />
                  )}
                />
                {errors.telefone?.message && (
                  <span className={styles.error}>{String(errors.telefone.message)}</span>
                )}
              </div>
              <div className={styles.field}>
                <label>WhatsApp *</label>
                <Controller
                  control={control}
                  name="whatsapp"
                  render={({ field }) => (
                    <PatternFormat
                      value={field.value || ""}
                      onValueChange={(values) => {
                        field.onChange(values.value);
                      }}
                      placeholder="(00) 00000-0000"
                      format={obterMascaraTelefone(field.value || "")}
                      onBlur={field.onBlur}
                    />
                  )}
                />
                {errors.whatsapp?.message && (
                  <span className={styles.error}>{String(errors.whatsapp.message)}</span>
                )}
              </div>
              {modo === "novo" && (
                <>
                  <div className={styles.field}>
                    <label>Sexo</label>
                    <select {...register("sexo")}>
                      <option value="">Selecione</option>
                      <option value="MASCULINO">Masculino</option>
                      <option value="FEMININO">Feminino</option>
                    </select>
                    {errors.sexo?.message && (
                      <span className={styles.error}>{String(errors.sexo.message)}</span>
                    )}
                  </div>
                  <div className={styles.field}>
                    <label>Data de Nascimento</label>
                    <input type="date" {...register("dataNascimento")} />
                    {errors.dataNascimento?.message && (
                      <span className={styles.error}>{String(errors.dataNascimento.message)}</span>
                    )}
                  </div>
                </>
              )}
              <div className={styles.field}>
                <label>Profissão</label>
                <input {...register("profissao")} />
              </div>
              <div className={styles.field}>
                <label>Escolaridade</label>
                <input {...register("escolaridade")} />
              </div>
              <div className={styles.field}>
                <label>Nome da Mãe</label>
                <input {...register("nomeMae")} />
              </div>
            </div>
          </div>

          <div className={styles.section}>
            <h3>Documentos</h3>
            <div className={styles.grid}>
              {!isEditing && (
                <div className={styles.field}>
                  <div className={styles.labelWithStatus}>
                    <label>CPF *</label>
                    {verificandoCpf && <span className={styles.cepLoading}>Verificando CPF...</span>}
                  </div>
                  <Controller
                    control={control}
                    name="cpf"
                    render={({ field }) => (
                      <PatternFormat
                        value={field.value || ""}
                        onValueChange={(values) => {
                          field.onChange(values.value);
                        }}
                        placeholder="000.000.000-00"
                        format="###.###.###-##"
                        onBlur={field.onBlur}
                        // O CPF localiza a identidade a vincular: não pode mudar nesse fluxo.
                        disabled={vinculando}
                      />
                    )}
                  />
                  {errors.cpf?.message && (
                    <span className={styles.error}>{String(errors.cpf.message)}</span>
                  )}
                </div>
              )}
              <div className={styles.field}>
                <label>Identidade</label>
                <input {...register("identidade")} />
              </div>
              <div className={styles.field}>
                <label>Órgão Expedidor</label>
                <input {...register("orgaoExpedidor")} />
              </div>
              <div className={styles.field}>
                <label>UF Identidade</label>
                <input
                  {...register("ufIdentidade")}
                  maxLength={2}
                  placeholder="UF"
                />
              </div>
            </div>

            {modo === "novo" && situacaoAtual === "CADASTRADO" && (
              <div className={styles.avisoInfo}>
                <strong>Este CPF já está cadastrado no NutriSaaS.</strong> Deseja vincular o paciente
                existente à sua clínica? Você informará os dados cadastrais que sua clínica vai manter;
                os dados cadastrados por outras clínicas não são exibidos.
                <div className={styles.acoesInline}>
                  <button type="button" className={styles.submitBtn} onClick={() => setVinculando(true)}>
                    Vincular paciente existente
                  </button>
                </div>
              </div>
            )}
            {modo === "novo" && situacaoAtual === "JA_VINCULADO" && (
              <div className={styles.avisoInfo}>
                <strong>Este paciente já está cadastrado na sua clínica.</strong>
                <div className={styles.acoesInline}>
                  <button type="button" className={styles.cancelBtn} onClick={() => navigate("/pacientes")}>
                    Ver pacientes
                  </button>
                </div>
              </div>
            )}
            {vinculando && (
              <p className={styles.nota}>
                Sexo e data de nascimento pertencem ao cadastro global do paciente e não podem ser
                alterados pela sua clínica. Preencha abaixo os dados cadastrais que sua clínica vai manter.
              </p>
            )}
          </div>

          {isEditing && pacienteData && <IdentidadeGlobalSection paciente={pacienteData} />}

          <div className={styles.section}>
            <h3>Endereço</h3>
            <div className={styles.grid}>
              <div className={styles.field}>
                <div className={styles.labelWithStatus}>
                  <label>CEP</label>
                  {carregandoCep && <span className={styles.cepLoading}>Buscando endereço...</span>}
                  {erroCep && <span className={styles.cepErrorText}>{erroCep}</span>}
                </div>

                <div className={styles.inputWrapper}>
                  <Controller
                    control={control}
                    name="cep"
                    render={({ field }) => (
                      <PatternFormat
                        value={field.value || ""}
                        onValueChange={(values) => {
                          field.onChange(values.value);
                          handleCepChange(values.value);
                        }}
                        placeholder="00000-000"
                        format="#####-###"
                        onBlur={(e) => {
                          field.onBlur();
                          handleCepChange(e.target.value);
                        }}
                      />
                    )}
                  />
                  {carregandoCep && (
                    <span className={styles.spinnerIcon}>
                      <span className={styles.spinner} />
                    </span>
                  )}
                </div>
              </div>
              <div className={styles.field}>
                <label>Endereço</label>
                <input {...register("endereco")} />
              </div>
              <div className={styles.field}>
                <label>Bairro</label>
                <input {...register("bairro")} />
              </div>
              <div className={styles.field}>
                <label>Município</label>
                <input {...register("municipio")} />
              </div>
              <div className={styles.field}>
                <label>UF</label>
                <input {...register("uf")} maxLength={2} placeholder="UF" />
              </div>
            </div>
          </div>

          <div className={styles.section}>
            <h3>Convênio</h3>
            <div className={styles.grid}>
              <div className={styles.field}>
                <label>Convênio</label>
                <select {...register("convenioId")}>
                  <option value="">Particular</option>
                  {convenios?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
                {errors.convenioId?.message && (
                  <span className={styles.error}>{String(errors.convenioId.message)}</span>
                )}
              </div>
              <div className={styles.field}>
                <label>Número Carteira</label>
                <input {...register("numeroCarteira")} />
              </div>
              <div className={styles.field}>
                <label>Validade Carteira</label>
                <input type="date" {...register("validadeCarteira")} />
                {errors.validadeCarteira?.message && (
                  <span className={styles.error}>{String(errors.validadeCarteira.message)}</span>
                )}
              </div>
            </div>
          </div>

          {isEditing && id && <CompartilhamentoHistoricoSection pacienteId={id} />}

          <div className={styles.footer}>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={() => (vinculando ? setVinculando(false) : navigate("/pacientes"))}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className={styles.submitBtn}
              disabled={mutation.isPending || cadastroBloqueado || verificandoCpf}
            >
              {mutation.isPending
                ? "Salvando..."
                : isEditing
                  ? "Salvar"
                  : vinculando
                    ? "Vincular à minha clínica"
                    : "Cadastrar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
