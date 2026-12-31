import { useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { useQueryClient } from '@tanstack/react-query';
import {
  MotivoTrocaAssinatura,
  type AdicionalBackoffice,
  type AssinaturaBackoffice,
  type CatalogoBackoffice,
  type ClinicaDetalheBackoffice,
  type CortesiaBackoffice,
  type TrocaDeAssinatura,
  type TrocarAssinaturaInput,
} from '@nutricao/shared';
import { trocarAssinatura } from '@/services/backoffice';
import { ModalFormulario } from '../ModalFormulario';
import { ROTULOS_MOTIVO_TROCA } from '../rotulosClinica';
import { CHAVE_CATALOGO, useAcaoClinica } from '../useClinicas';
import {
  alternarAdicional,
  ehGratuito,
  formularioInicial,
  lerFormulario,
  trocarPlano,
  type FormularioAssinatura,
} from './formularioAssinatura';
import { AvisosDaTroca, TabelaResumo } from './ResumoDaTroca';
import { ehRedundante, estadoAtual, preverAssentos } from './resumoAssinatura';
import styles from '../Clinicas.module.scss';

interface Props {
  clinica: ClinicaDetalheBackoffice;
  assinatura: AssinaturaBackoffice;
  catalogo: CatalogoBackoffice;
  cortesias: CortesiaBackoffice[];
  onSalvo: (resultado: TrocaDeAssinatura) => void;
  /** 409: alguém mudou a assinatura ou o catálogo. Nada foi salvo. */
  onConflito: () => void;
  onFechar: () => void;
}

const foraDeVenda = (ativo: boolean) => (ativo ? '' : ' (fora de venda)');

/** Edição da assinatura, com o antes e depois calculado a cada mudança, logo acima do Confirmar. */
export function ModalTrocarAssinatura(props: Props) {
  const { clinica, assinatura, catalogo, cortesias, onSalvo, onConflito, onFechar } = props;
  const contexto = { assinatura, catalogo };
  const [formulario, setFormulario] = useState(() => formularioInicial(assinatura, catalogo));
  /** Os erros só aparecem depois da primeira tentativa. */
  const [tentou, setTentou] = useState(false);
  const queryClient = useQueryClient();
  const { mutate, isPending, error } = useAcaoClinica((pedido: TrocarAssinaturaInput) =>
    trocarAssinatura(clinica.id, pedido),
  );

  const { erros, depois, retirados, pedido } = lerFormulario(formulario, contexto);
  const antes = estadoAtual(assinatura, catalogo);
  const previsao =
    depois &&
    preverAssentos({ antes, depois, retirados, catalogo, cortesias, quotas: clinica.limites.quotas, motivo: formulario.motivo });
  const mudar = (campos: Partial<FormularioAssinatura>) => setFormulario((atual) => ({ ...atual, ...campos }));
  const erroDe = (campo: string) =>
    tentou && erros[campo] ? <span className={styles.erroCampo}>{erros[campo]}</span> : null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    setTentou(true);
    if (!pedido) return;
    mutate(pedido, {
      onSuccess: onSalvo,
      onError: (erro) => {
        if (!isAxiosError(erro) || erro.response?.status !== 409) return;
        // O plano pode ter saído de venda: o catálogo também precisa ser relido.
        void queryClient.invalidateQueries({ queryKey: CHAVE_CATALOGO });
        onConflito();
      },
    });
  }

  const planoEscolhido = catalogo.planos.find((p) => p.codigo === formulario.planoCodigo);
  const planos = catalogo.planos.filter((p) => p.ativo || p.codigo === antes.planoCodigo);
  const mostrarVencimento = !ehGratuito(formulario.planoCodigo) || Object.keys(formulario.adicionais).length > 0;

  function opcaoDeAdicional(item: AdicionalBackoffice) {
    const campos = formulario.adicionais[item.codigo];
    const incluido = !!planoEscolhido && ehRedundante(planoEscolhido, item);
    const mudarCampos = (novos: Partial<NonNullable<typeof campos>>) =>
      mudar({ adicionais: { ...formulario.adicionais, [item.codigo]: { ...campos, ...novos } } });
    return (
      <div key={item.codigo} className={styles.opcao}>
        <label className={styles.marcacao}>
          <input
            type="checkbox"
            checked={!!campos}
            disabled={isPending || (incluido && !campos)}
            onChange={() => setFormulario((atual) => alternarAdicional(atual, item.codigo, contexto))}
          />
          {item.nome}
          {foraDeVenda(item.ativo)}
          {incluido && ' — já incluído no plano'}
        </label>
        {campos && !incluido && (
          <div className={styles.grupoCampos}>
            {item.multiplicavel && (
              <div className={styles.campo}>
                <label htmlFor={`quantidade-${item.codigo}`}>Quantidade</label>
                <input
                  id={`quantidade-${item.codigo}`}
                  inputMode="numeric"
                  value={campos.quantidade}
                  onChange={(e) => mudarCampos({ quantidade: e.target.value })}
                  disabled={isPending}
                />
              </div>
            )}
            <div className={styles.campo}>
              <label htmlFor={`preco-${item.codigo}`}>Preço unitário (R$)</label>
              <input
                id={`preco-${item.codigo}`}
                inputMode="decimal"
                placeholder="0,00"
                value={campos.preco}
                onChange={(e) => mudarCampos({ preco: e.target.value })}
                disabled={isPending}
              />
            </div>
          </div>
        )}
        {campos && erroDe(`adicional:${item.codigo}`)}
      </div>
    );
  }

  return (
    <ModalFormulario
      titulo="Editar assinatura"
      descricao={`O que estiver aqui ao confirmar passa a ser a assinatura de ${clinica.nome}.`}
      largo
      perigo={previsao?.saida === 'NA_HORA' && previsao.excedentes.length > 0}
      pendente={isPending}
      erro={error}
      onEnviar={enviar}
      onFechar={onFechar}
    >
      <div className={styles.grupoCampos}>
        <div className={styles.campo}>
          <label htmlFor="plano-assinatura">Plano</label>
          <select
            id="plano-assinatura"
            autoFocus
            value={formulario.planoCodigo}
            onChange={(e) => {
              const codigo = e.target.value;
              setFormulario((atual) => trocarPlano(atual, codigo, contexto));
            }}
            disabled={isPending}
          >
            {planos.map((p) => (
              <option key={p.codigo} value={p.codigo}>
                {p.nome}
                {foraDeVenda(p.ativo)}
              </option>
            ))}
          </select>
        </div>
        {!ehGratuito(formulario.planoCodigo) && (
          <div className={styles.campo}>
            <label htmlFor="preco-plano">Preço do plano (R$)</label>
            <input
              id="preco-plano"
              inputMode="decimal"
              placeholder="0,00"
              value={formulario.precoPlano}
              onChange={(e) => mudar({ precoPlano: e.target.value })}
              disabled={isPending}
            />
            {erroDe('precoPlano')}
          </div>
        )}
        {mostrarVencimento && (
          <div className={styles.campo}>
            <label htmlFor="dia-vencimento">Dia de vencimento (1 a 28)</label>
            <input
              id="dia-vencimento"
              inputMode="numeric"
              value={formulario.diaVencimento}
              onChange={(e) => mudar({ diaVencimento: e.target.value })}
              disabled={isPending}
            />
            {erroDe('diaVencimento')}
          </div>
        )}
      </div>

      {catalogo.adicionais.length > 0 && (
        <fieldset className={styles.opcoes}>
          <legend>Adicionais</legend>
          {catalogo.adicionais.map(opcaoDeAdicional)}
        </fieldset>
      )}

      <div className={styles.campo}>
        <label htmlFor="motivo-troca">Motivo</label>
        <select
          id="motivo-troca"
          value={formulario.motivo}
          onChange={(e) => mudar({ motivo: e.target.value as FormularioAssinatura['motivo'] })}
          disabled={isPending}
        >
          <option value="">Selecione</option>
          {Object.values(MotivoTrocaAssinatura).map((motivo) => (
            <option key={motivo} value={motivo}>
              {ROTULOS_MOTIVO_TROCA[motivo]}
            </option>
          ))}
        </select>
        {erroDe('motivo')}
      </div>
      <div className={styles.campo}>
        <label htmlFor="observacao-troca">Observação (opcional)</label>
        <textarea
          id="observacao-troca"
          rows={2}
          maxLength={500}
          value={formulario.observacao}
          onChange={(e) => mudar({ observacao: e.target.value })}
          disabled={isPending}
        />
      </div>

      {depois && previsao ? (
        <>
          <TabelaResumo antes={antes} depois={depois} />
          <AvisosDaTroca retirados={retirados} previsao={previsao} />
        </>
      ) : (
        <p>Preencha preço, quantidade e vencimento para ver o antes e o depois.</p>
      )}
      {erroDe('geral')}
    </ModalFormulario>
  );
}
