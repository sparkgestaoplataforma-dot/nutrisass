import { useState, type FormEvent } from 'react';
import {
  ROTULOS_COTA,
  ROTULOS_RECURSO,
  type AlterarCortesiaInput,
  type ChaveCota,
  type ClinicaDetalheBackoffice,
  type ConcederCortesiaInput,
  type CortesiaBackoffice,
} from '@nutricao/shared';
import { alterarCortesia, concederCortesia, encerrarCortesia } from '@/services/backoffice';
import { ModalComMotivo } from '../ModalComMotivo';
import { ModalFormulario } from '../ModalFormulario';
import { useAcaoClinica } from '../useClinicas';
import {
  FORMULARIO_CORTESIA_VAZIO,
  LISTA_COTAS,
  LISTA_RECURSOS,
  beneficiosQueVoltam,
  beneficiosSubstituidos,
  descreverBeneficios,
  diaDoPrazo,
  montarConcessao,
  montarPrazo,
  type FormularioCortesia,
  type PrazoCortesia,
} from './cortesias';
import styles from '../Clinicas.module.scss';

interface Props {
  clinica: ClinicaDetalheBackoffice;
  onFechar: () => void;
}

interface CampoPrazoProps {
  prazo: PrazoCortesia;
  pendente: boolean;
  onMudar: (prazo: PrazoCortesia) => void;
}

function CampoPrazo({ prazo, pendente, onMudar }: CampoPrazoProps) {
  return (
    <div className={styles.campo}>
      <label htmlFor="prazo-cortesia">Vale até o fim do dia</label>
      <input
        id="prazo-cortesia"
        type="date"
        min={diaDoPrazo(new Date().toISOString())}
        value={prazo.dia}
        onChange={(e) => onMudar({ ...prazo, dia: e.target.value })}
        disabled={pendente || prazo.semPrazo}
      />
      <label className={styles.marcacao}>
        <input
          type="checkbox"
          checked={prazo.semPrazo}
          onChange={(e) => onMudar({ ...prazo, semPrazo: e.target.checked })}
          disabled={pendente}
        />
        Sem prazo: vale até ser encerrada
      </label>
    </div>
  );
}

function AvisoBeneficios({ texto, beneficios }: { texto: string; beneficios: string[] }) {
  if (beneficios.length === 0) return null;
  return (
    <div className={styles.aviso} role="status">
      <div>
        <p>{texto}</p>
        <ul>
          {beneficios.map((beneficio) => (
            <li key={beneficio}>{beneficio}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ModalConcederCortesia({ clinica, cortesias, onFechar }: Props & { cortesias: CortesiaBackoffice[] }) {
  const [formulario, setFormulario] = useState(FORMULARIO_CORTESIA_VAZIO);
  const [erroCampos, setErroCampos] = useState('');
  const { mutate, isPending, error } = useAcaoClinica((dados: ConcederCortesiaInput) =>
    concederCortesia(clinica.id, dados),
  );

  function mudar(campos: Partial<FormularioCortesia>) {
    setErroCampos('');
    setFormulario((atual) => ({ ...atual, ...campos }));
  }
  const mudarCota = (chave: ChaveCota, campos: Partial<FormularioCortesia['cotas'][ChaveCota]>) =>
    mudar({ cotas: { ...formulario.cotas, [chave]: { ...formulario.cotas[chave], ...campos } } });

  function confirmar(motivo: string) {
    const montagem = montarConcessao(formulario, motivo);
    if ('erro' in montagem) setErroCampos(montagem.erro);
    else mutate(montagem.dados, { onSuccess: onFechar });
  }

  return (
    <ModalComMotivo
      titulo="Conceder cortesia"
      descricao={`Libera limites para ${clinica.nome} sem cobrar. O número é o total: vale o maior entre ele e o do plano, e os adicionais contratados somam por cima.`}
      perigo={false}
      largo
      pendente={isPending}
      erro={error}
      onConfirmar={confirmar}
      onFechar={onFechar}
    >
      <fieldset className={styles.opcoes}>
        <legend>Cotas</legend>
        {LISTA_COTAS.map((chave) => {
          const { modo, valor } = formulario.cotas[chave];
          return (
            <div key={chave} className={styles.grupoCampos}>
              <div className={styles.campo}>
                <label htmlFor={`modo-${chave}`}>{ROTULOS_COTA[chave]}</label>
                <select
                  id={`modo-${chave}`}
                  value={modo}
                  onChange={(e) => mudarCota(chave, { modo: e.target.value as typeof modo })}
                  disabled={isPending}
                >
                  <option value="">Não muda</option>
                  <option value="NUMERO">Até um total</option>
                  <option value="ILIMITADO">Ilimitado</option>
                </select>
              </div>
              {modo === 'NUMERO' && (
                <div className={styles.campo}>
                  <label htmlFor={`total-${chave}`}>Total</label>
                  <input
                    id={`total-${chave}`}
                    inputMode="numeric"
                    maxLength={6}
                    value={valor}
                    onChange={(e) => mudarCota(chave, { valor: e.target.value })}
                    disabled={isPending}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      <fieldset className={styles.opcoes}>
        <legend>Recursos</legend>
        {LISTA_RECURSOS.map((chave) => (
          <label key={chave} className={styles.marcacao}>
            <input
              type="checkbox"
              checked={!!formulario.recursos[chave]}
              onChange={(e) => mudar({ recursos: { ...formulario.recursos, [chave]: e.target.checked } })}
              disabled={isPending}
            />
            {ROTULOS_RECURSO[chave]}
          </label>
        ))}
      </fieldset>
      <CampoPrazo prazo={formulario.prazo} pendente={isPending} onMudar={(prazo) => mudar({ prazo })} />
      <AvisoBeneficios
        texto="Enquanto a nova valer, ela substitui o que já é cortesia:"
        beneficios={beneficiosSubstituidos(cortesias, formulario)}
      />
      {erroCampos && (
        <span className={styles.erroCampo} role="alert">
          {erroCampos}
        </span>
      )}
    </ModalComMotivo>
  );
}

export function ModalPrazoCortesia({ clinica, cortesia, onFechar }: Props & { cortesia: CortesiaBackoffice }) {
  const inicial: PrazoCortesia = { semPrazo: cortesia.validoAte === null, dia: diaDoPrazo(cortesia.validoAte) };
  const [prazo, setPrazo] = useState(inicial);
  const [erroCampos, setErroCampos] = useState('');
  const { mutate, isPending, error } = useAcaoClinica((dados: AlterarCortesiaInput) =>
    alterarCortesia(clinica.id, cortesia.id, dados),
  );
  const igual = prazo.semPrazo ? inicial.semPrazo : !inicial.semPrazo && prazo.dia === inicial.dia;

  function enviar(e: FormEvent) {
    e.preventDefault();
    const montagem = montarPrazo(prazo);
    if ('erro' in montagem) setErroCampos(montagem.erro);
    else mutate(montagem.dados, { onSuccess: onFechar });
  }

  return (
    <ModalFormulario
      titulo="Mudar prazo da cortesia"
      descricao={`${descreverBeneficios(cortesia).join(', ')}. Para mudar os valores, conceda outra cortesia.`}
      pendente={isPending}
      erro={error}
      bloqueado={igual}
      onEnviar={enviar}
      onFechar={onFechar}
    >
      <CampoPrazo
        prazo={prazo}
        pendente={isPending}
        onMudar={(novo) => {
          setErroCampos('');
          setPrazo(novo);
        }}
      />
      {erroCampos && (
        <span className={styles.erroCampo} role="alert">
          {erroCampos}
        </span>
      )}
    </ModalFormulario>
  );
}

export function ModalEncerrarCortesia({
  clinica,
  cortesias,
  cortesia,
  onFechar,
}: Props & { cortesias: CortesiaBackoffice[]; cortesia: CortesiaBackoffice }) {
  const { mutate, isPending, error } = useAcaoClinica((motivo: string) =>
    encerrarCortesia(clinica.id, cortesia.id, { motivo }),
  );
  return (
    <ModalComMotivo
      titulo="Encerrar cortesia"
      descricao={`Deixa de valer na hora: ${descreverBeneficios(cortesia).join(', ')}. Se a equipe ficar acima do limite, a clínica tem 60 dias para se ajustar.`}
      perigo
      pendente={isPending}
      erro={error}
      onConfirmar={(motivo) => mutate(motivo, { onSuccess: onFechar })}
      onFechar={onFechar}
    >
      <AvisoBeneficios
        texto="Volta a valer uma cortesia anterior, ainda vigente:"
        beneficios={beneficiosQueVoltam(cortesias, cortesia)}
      />
    </ModalComMotivo>
  );
}
