import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  ROTULOS_COTA,
  ROTULOS_RECURSO,
  type AdicionalCatalogo,
  type CatalogoAssinaturas,
  type MinhaAssinatura,
  type PlanoCatalogo,
} from '@nutricao/shared';
import { Skeleton } from '@/components/Loading/Skeleton';
import { useEntitlements } from '@/hooks/useEntitlements';
import { buscarCatalogo, buscarMinhaAssinatura } from '@/services/assinaturas';
import { useAuthStore } from '@/stores/authStore';
import { linkWhatsappComercial } from '@/utils/whatsappComercial';
import { formatarCentavos, formatarDataBR, rotuloStatus } from './formatosPlano';
import { podeVerPlano } from './permissoesPlano';
import { sugerirPlanoPeloTeto } from './tetoInteligente';
import styles from './MeuPlanoConfig.module.scss';

const COTAS = Object.values(CHAVES_COTA);
const RECURSOS = Object.values(CHAVES_RECURSO);

/** Aba "Meu Plano & Assinatura" (F2.6, SAASN-237): só leitura; contratar abre o WhatsApp comercial. */
export function MeuPlanoConfig() {
  const user = useAuthStore((s) => s.user);
  const habilitada = podeVerPlano(user?.perfil) && Boolean(user?.clinicaId);

  const assinatura = useQuery({
    queryKey: ['assinaturas', 'minha-assinatura', user?.clinicaId],
    queryFn: buscarMinhaAssinatura,
    enabled: habilitada,
  });
  const catalogo = useQuery({
    queryKey: ['assinaturas', 'catalogo', user?.clinicaId],
    queryFn: buscarCatalogo,
    enabled: habilitada,
  });

  if (assinatura.isError || catalogo.isError) {
    return (
      <ErroAoCarregar
        mensagem="Não foi possível carregar os dados do seu plano."
        onTentarDeNovo={() => {
          if (assinatura.isError) assinatura.refetch();
          if (catalogo.isError) catalogo.refetch();
        }}
      />
    );
  }

  if (!assinatura.data || !catalogo.data) return <Skeleton height={240} />;

  return (
    <div className={styles.container}>
      <PlanoAtual assinatura={assinatura.data} />
      <UsoDasCotas />
      <ComparacaoDePlanos assinatura={assinatura.data} planos={catalogo.data.planos} />
      <Adicionais assinatura={assinatura.data} catalogo={catalogo.data} />
    </div>
  );
}

function ErroAoCarregar({ mensagem, onTentarDeNovo }: { mensagem: string; onTentarDeNovo: () => void }) {
  return (
    <div className={styles.erro} role="alert">
      <p>{mensagem}</p>
      <button className={styles.tentarBtn} onClick={onTentarDeNovo}>
        Tentar de novo
      </button>
    </div>
  );
}

function PlanoAtual({ assinatura }: { assinatura: MinhaAssinatura }) {
  const cancelando = assinatura.status === 'CANCELAMENTO_AGENDADO';

  return (
    <section className={styles.secao}>
      <div className={styles.cabecalho}>
        <h3>Plano {assinatura.plano.nome}</h3>
        <span className={`${styles.selo} ${assinatura.status === 'EM_TOLERANCIA' ? styles.alerta : ''}`}>
          {rotuloStatus(assinatura)}
        </span>
      </div>
      <dl className={styles.dados}>
        <div>
          <dt>Plano por mês</dt>
          <dd>{formatarCentavos(assinatura.plano.precoContratadoCentavos)}</dd>
        </div>
        {assinatura.proximoVencimento && (
          <div>
            <dt>{cancelando ? 'Acesso até' : 'Próximo vencimento'}</dt>
            <dd>{formatarDataBR(assinatura.proximoVencimento)}</dd>
          </div>
        )}
        <div>
          <dt>Total mensal</dt>
          <dd>{formatarCentavos(assinatura.totalMensalCentavos)}</dd>
        </div>
      </dl>
      {assinatura.adicionais.length > 0 && (
        <ul className={styles.lista}>
          {assinatura.adicionais.map((a) => (
            <li key={a.codigo}>
              <span>
                {a.nome}
                {a.quantidade > 1 && ` × ${a.quantidade}`}
                {a.removerNoFimDoCiclo && <small> (sai no fim do ciclo)</small>}
              </span>
              <span>{formatarCentavos(a.precoUnitarioContratadoCentavos * a.quantidade)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UsoDasCotas() {
  // As telas de cadastro não invalidam os limites: aqui o uso é lido de novo a cada abertura.
  const { dados, erro, recarregar } = useEntitlements({ sempreAtual: true });

  if (!dados) {
    return (
      <section className={styles.secao}>
        <h3>Uso do plano</h3>
        {erro ? (
          <ErroAoCarregar mensagem="Não foi possível carregar o uso das cotas." onTentarDeNovo={() => recarregar()} />
        ) : (
          <Skeleton height={160} />
        )}
      </section>
    );
  }

  return (
    <section className={styles.secao}>
      <h3>Uso do plano</h3>
      <ul className={styles.lista}>
        {COTAS.map((chave) => {
          const { uso, limite } = dados.quotas[chave];
          return (
            <li key={chave}>
              <span>{ROTULOS_COTA[chave]}</span>
              <span>{`${uso} / ${limite ?? 'Ilimitado'}`}</span>
            </li>
          );
        })}
        {RECURSOS.map((chave) => (
          <li key={chave}>
            <span>{ROTULOS_RECURSO[chave]}</span>
            <span>{dados.features[chave] ? 'Incluído' : 'Não incluído'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Planos acima do atual. O plano atual pode ter saído da vitrine (inativo): sem a ordem dele,
 * compara pelo preço contratado.
 */
function ehPlanoSuperior(plano: PlanoCatalogo, assinatura: MinhaAssinatura, planos: PlanoCatalogo[]): boolean {
  const atual = planos.find((p) => p.codigo === assinatura.plano.codigo);
  return atual
    ? plano.ordemExibicao > atual.ordemExibicao
    : plano.precoCentavos > assinatura.plano.precoContratadoCentavos;
}

function BotaoContratar({ plano }: { plano: PlanoCatalogo }) {
  const link = linkWhatsappComercial(`Olá! Quero contratar o plano ${plano.nome}.`);
  if (!link) return null;
  return (
    <a className={styles.contratarBtn} href={link} target="_blank" rel="noopener noreferrer">
      Contratar
    </a>
  );
}

function ComparacaoDePlanos({ assinatura, planos }: { assinatura: MinhaAssinatura; planos: PlanoCatalogo[] }) {
  return (
    <section className={styles.secao}>
      <h3>Planos</h3>
      <div className={styles.planos}>
        {planos.map((plano) => {
          const atual = plano.codigo === assinatura.plano.codigo;
          return (
            <article key={plano.codigo} className={`${styles.plano} ${atual ? styles.atual : ''}`} data-plano={plano.codigo}>
              <div className={styles.cabecalho}>
                <h4>{plano.nome}</h4>
                {plano.destaqueAncora && <span className={styles.selo}>Recomendado</span>}
              </div>
              <p className={styles.preco}>
                {formatarCentavos(plano.precoCentavos)}
                <small>/mês</small>
              </p>
              <p className={styles.descricao}>{plano.descricao}</p>
              <ul className={styles.lista}>
                {COTAS.map((chave) => (
                  <li key={chave}>
                    <span>{ROTULOS_COTA[chave]}</span>
                    <span>{plano.cotas[chave] ?? 'Ilimitado'}</span>
                  </li>
                ))}
                {RECURSOS.map((chave) => (
                  <li key={chave}>
                    <span>{ROTULOS_RECURSO[chave]}</span>
                    <span>{plano.recursos[chave] ? 'Incluído' : 'Não incluído'}</span>
                  </li>
                ))}
              </ul>
              {atual && <span className={styles.planoAtual}>Plano atual</span>}
              {!atual && ehPlanoSuperior(plano, assinatura, planos) && <BotaoContratar plano={plano} />}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function Adicionais({ assinatura, catalogo }: { assinatura: MinhaAssinatura; catalogo: CatalogoAssinaturas }) {
  const [quantidades, setQuantidades] = useState<Record<string, number>>({});
  if (catalogo.adicionais.length === 0) return null;

  const planoNaVitrine = catalogo.planos.find((p) => p.codigo === assinatura.plano.codigo);
  const sugerido =
    planoNaVitrine &&
    sugerirPlanoPeloTeto({
      planoAtual: {
        ordemExibicao: planoNaVitrine.ordemExibicao,
        precoCentavos: assinatura.plano.precoContratadoCentavos,
      },
      adicionaisSelecionados: [
        // O que sai no fim do ciclo não pesa na escolha do próximo plano.
        ...assinatura.adicionais
          .filter((a) => !a.removerNoFimDoCiclo)
          .map((a) => ({ precoCentavos: a.precoUnitarioContratadoCentavos, quantidade: a.quantidade })),
        ...catalogo.adicionais.map((a) => ({
          precoCentavos: a.precoCentavos ?? 0,
          quantidade: quantidades[a.codigo] ?? 0,
        })),
      ],
      planos: catalogo.planos,
    });

  return (
    <section className={styles.secao}>
      <h3>Adicionais</h3>
      <ul className={styles.lista}>
        {catalogo.adicionais.map((adicional) => (
          <li key={adicional.codigo} data-adicional={adicional.codigo}>
            <span>
              <strong>{adicional.nome}</strong>
              <small className={styles.descricao}>{adicional.descricao}</small>
            </span>
            <SeletorDeAdicional
              adicional={adicional}
              contratado={assinatura.adicionais.some((a) => a.codigo === adicional.codigo)}
              quantidade={quantidades[adicional.codigo] ?? 0}
              onChange={(quantidade) => setQuantidades((atual) => ({ ...atual, [adicional.codigo]: quantidade }))}
            />
          </li>
        ))}
      </ul>
      {sugerido && (
        <div className={styles.sugestao} role="status">
          <p>
            Com esses adicionais, o total chega ao preço do plano {sugerido.nome} (
            {formatarCentavos(sugerido.precoCentavos)}/mês). Vale mais a pena mudar de plano.
          </p>
          <BotaoContratar plano={sugerido} />
        </div>
      )}
    </section>
  );
}

interface SeletorProps {
  adicional: AdicionalCatalogo;
  contratado: boolean;
  quantidade: number;
  onChange: (quantidade: number) => void;
}

function SeletorDeAdicional({ adicional, contratado, quantidade, onChange }: SeletorProps) {
  const preco = adicional.disponivel ? adicional.precoCentavos : null;
  if (contratado && (preco === null || !adicional.multiplicavel)) return <span className={styles.selo}>Contratado</span>;
  if (preco === null) return <span className={styles.selo}>Em breve</span>;

  return (
    <span className={styles.seletor}>
      {formatarCentavos(preco)}
      <input
        type="number"
        min={0}
        max={adicional.multiplicavel ? undefined : 1}
        step={1}
        value={quantidade}
        aria-label={`Quantidade de ${adicional.nome}`}
        onChange={(e) => {
          const valor = Math.max(0, Math.trunc(Number(e.target.value)) || 0);
          onChange(adicional.multiplicavel ? valor : Math.min(valor, 1));
        }}
      />
    </span>
  );
}
