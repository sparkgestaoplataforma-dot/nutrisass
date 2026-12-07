import { useState } from 'react';
import { PatternFormat } from 'react-number-format';
import { cpfValido } from '@nutricao/shared';
import styles from './Consentimento.module.scss';

interface Props {
  textoBotao: string;
  enviando: boolean;
  erro: string | null;
  onConfirmar: (dados: { cpf: string; dataNascimento: string }) => void;
}

/**
 * Verificação de identidade do paciente (CPF + data de nascimento), exigida antes de
 * exibir o termo ou de revogar: a posse do link, sozinha, não comprova a identidade.
 */
export function IdentidadeForm({ textoBotao, enviando, erro, onConfirmar }: Props) {
  const [cpf, setCpf] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (!cpfValido(cpf)) {
      setErroLocal('Informe um CPF válido.');
      return;
    }
    if (!dataNascimento) {
      setErroLocal('Informe sua data de nascimento.');
      return;
    }
    setErroLocal(null);
    onConfirmar({ cpf, dataNascimento });
  }

  const mensagem = erroLocal ?? erro;

  return (
    <form className={styles.form} onSubmit={confirmar}>
      <p className={styles.texto}>Para continuar, confirme seus dados:</p>
      {mensagem && <div className={styles.erro}>{mensagem}</div>}
      <label className={styles.campo}>
        <span>CPF</span>
        <PatternFormat
          value={cpf}
          onValueChange={(values) => setCpf(values.value)}
          format="###.###.###-##"
          placeholder="000.000.000-00"
          inputMode="numeric"
          autoComplete="off"
        />
      </label>
      <label className={styles.campo}>
        <span>Data de nascimento</span>
        <input type="date" value={dataNascimento} onChange={(e) => setDataNascimento(e.target.value)} />
      </label>
      <button type="submit" className={styles.botaoPrimario} disabled={enviando}>
        {enviando ? 'Verificando...' : textoBotao}
      </button>
    </form>
  );
}
