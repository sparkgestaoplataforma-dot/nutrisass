import { Component, type ReactNode } from 'react';
import { LoadingError } from './LoadingError';

interface LimiteDeErroProps {
  mensagem: string;
  children: ReactNode;
}

/**
 * Mostra um aviso no lugar da tela em branco quando o conteúdo falha ao carregar. O caso típico
 * é o `React.lazy` de uma aba aberta antes de um deploy: o arquivo antigo não existe mais. O
 * React guarda a falha do import, então só recarregar a página resolve.
 */
export class LimiteDeErro extends Component<LimiteDeErroProps, { falhou: boolean }> {
  state = { falhou: false };

  static getDerivedStateFromError() {
    return { falhou: true };
  }

  render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <LoadingError
        message={this.props.mensagem}
        retryLabel="Recarregar"
        onRetry={() => window.location.reload()}
      />
    );
  }
}
