import { useState, useEffect } from 'react';
import { ConveniosConfig } from './Convenios/ConveniosConfig';
import { ModoOperacaoConfig } from './ModoOperacao/ModoOperacaoConfig';
import { ExamesBaseConfig } from './ExamesBase/ExamesBaseConfig';
import { UsuariosConfig } from './Usuarios/UsuariosConfig';
import { podeGerenciarUsuarios } from './Usuarios/permissoesUsuarios';
import { ClinicaConfig } from './Clinica/ClinicaConfig';
import { MeuPlanoConfig } from './MeuPlano/MeuPlanoConfig';
import { podeVerPlano } from './MeuPlano/permissoesPlano';
import { PerfilConfig } from './Perfil/PerfilConfig';
import { useAuthStore } from '@/stores/authStore';
import { useIsAutonomo } from '@/hooks/useIsAutonomo';
import styles from './ConfigPage.module.scss';

type Tab = 'convenios' | 'exames' | 'usuarios' | 'modo' | 'clinica' | 'plano' | 'perfil';

export function ConfigPage() {
  const [tab, setTab] = useState<Tab>('convenios');
  const user = useAuthStore((s) => s.user);
  const isAutonomo = useIsAutonomo();
  // Dados da clínica e modo de operação são do proprietário (SAASN-201); no modo
  // AUTONOMO o único usuário é o proprietário.
  const isProprietario = user?.perfil === 'PROPRIETARIO' || isAutonomo;
  // Plano e preço contratado: só o perfil PROPRIETARIO, sem a exceção do modo AUTONOMO (SAASN-237).
  const exibirPlano = podeVerPlano(user?.perfil);
  // Usuários: só quem gerencia algum perfil; no modo AUTONOMO não há outros usuários (SAASN-215).
  const exibirUsuarios = !isAutonomo && podeGerenciarUsuarios(user?.perfil);

  useEffect(() => {
    const abaRestrita =
      ((tab === 'clinica' || tab === 'modo') && !isProprietario) ||
      (tab === 'plano' && !exibirPlano) ||
      (tab === 'usuarios' && !exibirUsuarios);
    if (abaRestrita) setTab('convenios');
  }, [tab, isProprietario, exibirPlano, exibirUsuarios]);

  return (
    <div>
      <div className={styles.tabs}>
        <button
          className={`${styles.tab} ${tab === 'convenios' ? styles.active : ''}`}
          onClick={() => setTab('convenios')}
        >
          Convênios
        </button>
        <button
          className={`${styles.tab} ${tab === 'exames' ? styles.active : ''}`}
          onClick={() => setTab('exames')}
        >
          Exames Base
        </button>
        {exibirUsuarios && (
          <button
            className={`${styles.tab} ${tab === 'usuarios' ? styles.active : ''}`}
            onClick={() => setTab('usuarios')}
          >
            Usuários
          </button>
        )}
        {isProprietario && (
          <button
            className={`${styles.tab} ${tab === 'modo' ? styles.active : ''}`}
            onClick={() => setTab('modo')}
          >
            Modo de Operação
          </button>
        )}
        {isProprietario && (
          <button
            className={`${styles.tab} ${tab === 'clinica' ? styles.active : ''}`}
            onClick={() => setTab('clinica')}
          >
            Clínica
          </button>
        )}
        {exibirPlano && (
          <button
            className={`${styles.tab} ${tab === 'plano' ? styles.active : ''}`}
            onClick={() => setTab('plano')}
          >
            Meu Plano &amp; Assinatura
          </button>
        )}
        <button
          className={`${styles.tab} ${tab === 'perfil' ? styles.active : ''}`}
          onClick={() => setTab('perfil')}
        >
          Meu Perfil (CRN)
        </button>
      </div>

      {tab === 'convenios' && <ConveniosConfig />}
      {tab === 'exames' && <ExamesBaseConfig />}
      {tab === 'usuarios' && exibirUsuarios && <UsuariosConfig />}
      {tab === 'modo' && isProprietario && <ModoOperacaoConfig />}
      {tab === 'clinica' && isProprietario && <ClinicaConfig />}
      {tab === 'plano' && exibirPlano && <MeuPlanoConfig />}
      {tab === 'perfil' && <PerfilConfig />}
    </div>
  );
}
