import { useState } from 'react';
import type { ClinicaDetalheBackoffice } from '@nutricao/shared';
import { alterarSituacaoClinica, alterarSituacaoVinculo, transferirPropriedade } from '@/services/backoffice';
import { rotuloPerfil } from '@/utils/perfil';
import { destinosDaTransferencia, type AcaoClinica } from './acoesClinica';
import { ModalComMotivo } from './ModalComMotivo';
import { useAcaoClinica } from './useClinicas';
import styles from './Clinicas.module.scss';

interface Props {
  clinica: ClinicaDetalheBackoffice;
  acao: AcaoClinica;
  onFechar: () => void;
}

function textosDaAcao(acao: AcaoClinica, { nome: nomeClinica, ativa }: ClinicaDetalheBackoffice) {
  switch (acao.tipo) {
    case 'SUSPENDER_CLINICA':
      return {
        titulo: 'Suspender clínica',
        descricao: `Toda a equipe de ${nomeClinica} perde o acesso à clínica na hora. Os dados são mantidos.`,
      };
    case 'REATIVAR_CLINICA':
      return { titulo: 'Reativar clínica', descricao: `A equipe ativa de ${nomeClinica} volta a ter acesso.` };
    case 'INATIVAR_VINCULO':
      return {
        titulo: 'Inativar usuário',
        descricao: `${acao.membro.nome} perde o acesso a ${nomeClinica} na hora. O acesso a outras clínicas não muda.`,
      };
    case 'REATIVAR_VINCULO':
      return {
        titulo: 'Reativar usuário',
        descricao: ativa
          ? `${acao.membro.nome} volta a ter acesso a ${nomeClinica} e ocupa uma vaga do plano.`
          : `${acao.membro.nome} volta a ocupar uma vaga do plano. ${nomeClinica} está suspensa: só terá acesso quando a clínica for reativada.`,
      };
    case 'TRANSFERIR_PROPRIEDADE':
      return {
        titulo: 'Transferir propriedade',
        descricao: `Quem recebe vira o proprietário de ${nomeClinica}, e o proprietário atual passa a administrador.`,
      };
  }
}

/** Confirmação de uma ação do operador. Fecha só no sucesso; a recusa da API aparece no modal. */
export function ModalAcaoClinica({ clinica, acao, onFechar }: Props) {
  const [destinoId, setDestinoId] = useState('');
  const destinos = destinosDaTransferencia(clinica.equipe);
  // A equipe é relida depois de um erro: o escolhido pode ter deixado de ser um destino.
  const destino = destinos.find((m) => m.usuarioId === destinoId);

  const { mutate, isPending, error } = useAcaoClinica((motivo: string): Promise<unknown> => {
    switch (acao.tipo) {
      case 'SUSPENDER_CLINICA':
      case 'REATIVAR_CLINICA':
        return alterarSituacaoClinica(clinica.id, { ativa: acao.tipo === 'REATIVAR_CLINICA', motivo });
      case 'INATIVAR_VINCULO':
      case 'REATIVAR_VINCULO':
        return alterarSituacaoVinculo(clinica.id, acao.membro.usuarioId, {
          status: acao.tipo === 'REATIVAR_VINCULO' ? 'ATIVO' : 'INATIVO',
          motivo,
        });
      case 'TRANSFERIR_PROPRIEDADE':
        return transferirPropriedade(clinica.id, { destinoUsuarioId: destinoId, motivo });
    }
  });

  const transferindo = acao.tipo === 'TRANSFERIR_PROPRIEDADE';

  return (
    <ModalComMotivo
      {...textosDaAcao(acao, clinica)}
      perigo={acao.tipo === 'SUSPENDER_CLINICA' || acao.tipo === 'INATIVAR_VINCULO'}
      pendente={isPending}
      erro={error}
      bloqueado={transferindo && !destino}
      onConfirmar={(motivo) => mutate(motivo, { onSuccess: onFechar })}
      onFechar={onFechar}
    >
      {transferindo && (
        <div className={styles.campo}>
          <label htmlFor="destino-propriedade">Novo proprietário</label>
          <select
            id="destino-propriedade"
            value={destino ? destinoId : ''}
            onChange={(e) => setDestinoId(e.target.value)}
            disabled={isPending}
          >
            <option value="">Selecione</option>
            {destinos.map((m) => (
              <option key={m.usuarioId} value={m.usuarioId}>
                {m.nome} ({rotuloPerfil(m.perfil)})
              </option>
            ))}
          </select>
        </div>
      )}
    </ModalComMotivo>
  );
}
