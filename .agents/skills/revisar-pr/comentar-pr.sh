#!/usr/bin/env bash
# Publica o relatório do revisor adversarial como comentário no PR.
#
# Uso: comentar-pr.sh <numero-do-pr> <arquivo-do-relatorio.md>
#
# Conta: tenta a conta do revisor (REVISOR_GH_USER, padrão abaixo) já logada no `gh`
# (`gh auth login` com essa conta, sem precisar ativá-la). Se ela não estiver
# disponível, publica com a conta ativa do `gh`. O cabeçalho "🤖 Agente Revisor"
# vai sempre, para o comentário nunca ser confundido com revisão humana.
set -euo pipefail

PR="${1:?informe o número do PR}"
RELATORIO="${2:?informe o arquivo do relatório}"
CONTA="${REVISOR_GH_USER:-sparkgestaoplataforma-dot}"

[ -s "$RELATORIO" ] || { echo "relatório vazio ou inexistente: $RELATORIO" >&2; exit 1; }

COMMIT="$(gh pr view "$PR" --json headRefOid --jq '.headRefOid' | cut -c1-7)"

if TOKEN="$(gh auth token --user "$CONTA" 2>/dev/null)" && [ -n "$TOKEN" ]; then
  AUTOR="$CONTA"
else
  TOKEN=""
  AUTOR="$(gh api user --jq '.login')"
  echo "aviso: conta $CONTA indisponível no gh; publicando como $AUTOR" >&2
fi

CORPO="$(mktemp)"
trap 'rm -f "$CORPO"' EXIT
{
  echo "> ## 🤖 Agente Revisor"
  echo "> Revisão adversarial automática (skill \`revisar-pr\`) do commit \`$COMMIT\`. Não substitui a revisão humana obrigatória da regra 04."
  echo
  cat "$RELATORIO"
} > "$CORPO"

if [ -n "$TOKEN" ]; then
  GH_TOKEN="$TOKEN" gh pr comment "$PR" --body-file "$CORPO"
else
  gh pr comment "$PR" --body-file "$CORPO"
fi
echo "comentário publicado no PR #$PR como $AUTOR"
