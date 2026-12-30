import { useEffect, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { alterarSituacaoClinicaSchema } from '@nutricao/shared';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import styles from './Clinicas.module.scss';

/** A regra do motivo é a mesma em todas as ações do operador. */
const formularioSchema = alterarSituacaoClinicaSchema.pick({ motivo: true });

interface Props {
  titulo: string;
  descricao: string;
  /** Ação que tira o acesso de alguém: botão vermelho. */
  perigo: boolean;
  pendente: boolean;
  erro: unknown;
  /** Falta escolher algo em `children`. */
  bloqueado?: boolean;
  onConfirmar: (motivo: string) => void;
  onFechar: () => void;
  children?: ReactNode;
}

/** Confirmação com motivo obrigatório, que vai para a auditoria. */
export function ModalComMotivo(props: Props) {
  const { titulo, descricao, perigo, pendente, erro, bloqueado, onConfirmar, onFechar, children } = props;
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ motivo: string }>({ resolver: zodResolver(formularioSchema), defaultValues: { motivo: '' } });

  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if (e.key === 'Escape' && !pendente) onFechar();
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [pendente, onFechar]);

  return (
    <div className={styles.fundoModal}>
      <form
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-modal-acao"
        onSubmit={handleSubmit(({ motivo }) => onConfirmar(motivo))}
        noValidate
      >
        <h2 id="titulo-modal-acao">{titulo}</h2>
        <p>{descricao}</p>
        {children}
        <div className={styles.campo}>
          <label htmlFor="motivo-acao">Motivo</label>
          <textarea id="motivo-acao" rows={3} maxLength={500} autoFocus disabled={pendente} {...register('motivo')} />
          {errors.motivo && <span className={styles.erroCampo}>{errors.motivo.message}</span>}
        </div>
        {erro != null && (
          <p className={styles.erroApi} role="alert">
            {mensagemErroApi(erro, 'Não foi possível concluir a ação. Tente novamente.')}
          </p>
        )}
        <div className={styles.acoesModal}>
          <button type="button" className={styles.botao} onClick={onFechar} disabled={pendente}>
            Cancelar
          </button>
          <button
            type="submit"
            className={perigo ? styles.botaoPerigo : styles.botaoPrimario}
            disabled={pendente || bloqueado}
          >
            {pendente ? 'Enviando...' : 'Confirmar'}
          </button>
        </div>
      </form>
    </div>
  );
}
