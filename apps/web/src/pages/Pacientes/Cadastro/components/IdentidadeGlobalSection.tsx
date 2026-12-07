import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PatternFormat } from 'react-number-format';
import { updateIdentidadePacienteSchema, type UpdateIdentidadePacienteInput } from '@nutricao/shared';
import { corrigirIdentidadePaciente, type Paciente } from '@/services/pacientes';
import { mensagemErroApi } from '@/services/api';
import styles from '../PacienteFormPage.module.scss';

const SEXO_ROTULO: Record<string, string> = { MASCULINO: 'Masculino', FEMININO: 'Feminino' };

function formatarCpf(cpf: string | null): string {
  if (!cpf) return '—';
  const d = cpf.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : cpf;
}

function dataIso(valor: string | null): string {
  return valor ? valor.split('T')[0] : '';
}

function formatarData(valor: string | null): string {
  const iso = dataIso(valor);
  if (!iso) return '—';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

interface Props {
  paciente: Paciente;
}

/**
 * Dados GLOBAIS de identidade (CPF, sexo e nascimento): somente leitura na edição da
 * ficha. A correção é uma operação separada, aceita pela API apenas quando o paciente
 * não é atendido em nenhuma outra clínica.
 */
export function IdentidadeGlobalSection({ paciente }: Props) {
  const queryClient = useQueryClient();
  const [corrigindo, setCorrigindo] = useState(false);
  const [cpf, setCpf] = useState(paciente.cpf ?? '');
  const [sexo, setSexo] = useState(paciente.sexo ?? '');
  const [dataNascimento, setDataNascimento] = useState(dataIso(paciente.dataNascimento));
  const [email, setEmail] = useState('');
  const [erroValidacao, setErroValidacao] = useState<string | null>(null);

  const correcao = useMutation({
    mutationFn: (dados: UpdateIdentidadePacienteInput) => corrigirIdentidadePaciente(paciente.id, dados),
    onSuccess: () => {
      setCorrigindo(false);
      queryClient.invalidateQueries({ queryKey: ['paciente', paciente.id] });
      queryClient.invalidateQueries({ queryKey: ['pacientes'] });
    },
  });

  function salvar() {
    // Só os dados alterados seguem para a API.
    const dados: Record<string, string> = {};
    if (cpf.replace(/\D/g, '') !== (paciente.cpf ?? '')) dados.cpf = cpf;
    if (sexo !== (paciente.sexo ?? '')) dados.sexo = sexo;
    if (dataNascimento !== dataIso(paciente.dataNascimento)) dados.dataNascimento = dataNascimento;
    if (email.trim()) dados.email = email.trim();

    const resultado = updateIdentidadePacienteSchema.safeParse(dados);
    if (!resultado.success) {
      setErroValidacao(resultado.error.issues[0]?.message ?? 'Dados inválidos');
      return;
    }
    setErroValidacao(null);
    correcao.mutate(resultado.data);
  }

  return (
    <div className={styles.section}>
      <h3>Identidade do paciente</h3>
      <p className={styles.nota}>
        CPF, sexo e data de nascimento identificam o paciente em todas as clínicas e não são
        alterados pela edição do cadastro da sua clínica.
      </p>

      {!corrigindo ? (
        <>
          <div className={styles.grid}>
            <div className={styles.field}>
              <label>CPF</label>
              <input value={formatarCpf(paciente.cpf)} disabled readOnly />
            </div>
            <div className={styles.field}>
              <label>Sexo</label>
              <input value={paciente.sexo ? SEXO_ROTULO[paciente.sexo] : '—'} disabled readOnly />
            </div>
            <div className={styles.field}>
              <label>Data de Nascimento</label>
              <input value={formatarData(paciente.dataNascimento)} disabled readOnly />
            </div>
          </div>
          <button type="button" className={styles.linkBtn} onClick={() => setCorrigindo(true)}>
            Corrigir dados de identidade
          </button>
        </>
      ) : (
        <>
          <p className={styles.nota}>
            A correção só é permitida para pacientes atendidos exclusivamente pela sua clínica.
          </p>
          {(erroValidacao || correcao.isError) && (
            <div className={styles.apiError}>
              {erroValidacao ?? mensagemErroApi(correcao.error, 'Não foi possível corrigir a identidade')}
            </div>
          )}
          <div className={styles.grid}>
            <div className={styles.field}>
              <label>CPF</label>
              <PatternFormat
                value={cpf}
                onValueChange={(values) => setCpf(values.value)}
                format="###.###.###-##"
                placeholder="000.000.000-00"
              />
            </div>
            <div className={styles.field}>
              <label>Sexo</label>
              <select value={sexo} onChange={(e) => setSexo(e.target.value)}>
                <option value="">Selecione</option>
                <option value="MASCULINO">Masculino</option>
                <option value="FEMININO">Feminino</option>
              </select>
            </div>
            <div className={styles.field}>
              <label>Data de Nascimento</label>
              <input type="date" value={dataNascimento} onChange={(e) => setDataNascimento(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label>E-mail para autorizações</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Deixe em branco para manter"
              />
            </div>
          </div>
          <div className={styles.acoesInline}>
            <button type="button" className={styles.cancelBtn} onClick={() => setCorrigindo(false)}>
              Cancelar
            </button>
            <button type="button" className={styles.submitBtn} onClick={salvar} disabled={correcao.isPending}>
              {correcao.isPending ? 'Salvando...' : 'Salvar identidade'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
