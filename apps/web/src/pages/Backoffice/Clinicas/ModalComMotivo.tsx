import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { alterarSituacaoClinicaSchema } from '@nutricao/shared';
import { ModalFormulario } from './ModalFormulario';
import styles from './Clinicas.module.scss';

/** A regra do motivo é a mesma em todas as ações do operador. */
const formularioSchema = alterarSituacaoClinicaSchema.pick({ motivo: true });

interface Props {
  titulo: string;
  descricao: string;
  /** Ação que tira o acesso de alguém: botão vermelho. */
  perigo: boolean;
  largo?: boolean;
  pendente: boolean;
  erro: unknown;
  /** Falta escolher algo em `children`. */
  bloqueado?: boolean;
  onConfirmar: (motivo: string) => void;
  onFechar: () => void;
  children?: ReactNode;
}

/** Confirmação com motivo obrigatório, que vai para a auditoria. */
export function ModalComMotivo({ onConfirmar, children, ...casca }: Props) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ motivo: string }>({ resolver: zodResolver(formularioSchema), defaultValues: { motivo: '' } });

  return (
    <ModalFormulario {...casca} onEnviar={handleSubmit(({ motivo }) => onConfirmar(motivo))}>
      {children}
      <div className={styles.campo}>
        <label htmlFor="motivo-acao">Motivo</label>
        <textarea
          id="motivo-acao"
          rows={3}
          maxLength={500}
          autoFocus={!casca.largo}
          disabled={casca.pendente}
          {...register('motivo')}
        />
        {errors.motivo && <span className={styles.erroCampo}>{errors.motivo.message}</span>}
      </div>
    </ModalFormulario>
  );
}
