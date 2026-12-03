import { HugeiconsIcon } from '@hugeicons/react';
import { Building04Icon } from '@hugeicons/core-free-icons';
import { nomeClinicaDeOrigem, type OrigemRegistro } from '@/utils/origemRegistro';
import styles from './OrigemRegistroBadge.module.scss';

/**
 * Identifica um registro do histórico compartilhado (criado em outra clínica, com
 * consentimento do paciente). Esses registros são somente leitura.
 */
export function OrigemRegistroBadge({ registro }: { registro: OrigemRegistro }) {
  const nome = nomeClinicaDeOrigem(registro);

  return (
    <span
      className={styles.badge}
      title={`Registro de ${nome}, compartilhado com autorização do paciente. Somente leitura.`}
    >
      <HugeiconsIcon icon={Building04Icon} size={12} strokeWidth={2} />
      <span className={styles.texto}>Registrado em {nome}</span>
      <span className={styles.somenteLeitura}>· somente leitura</span>
    </span>
  );
}
