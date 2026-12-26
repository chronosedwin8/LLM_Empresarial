#!/usr/bin/env bash
# Crea un usuario que solo puede buscar en internet con Amazon Bedrock AgentCore.
# Se ejecuta una vez en AWS CloudShell. Es seguro repetirlo: solo crea lo que falte.
set -euo pipefail
export AWS_PAGER=""
REGION="${REGION:-us-east-2}"
IAM_USER="${IAM_USER:-aiworkspace-busqueda}"

aws iam get-user --user-name "$IAM_USER" >/dev/null 2>&1 || aws iam create-user --user-name "$IAM_USER" >/dev/null
aws iam put-user-policy --user-name "$IAM_USER" --policy-name busqueda --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"bedrock-agentcore:InvokeWebSearch\",\"Resource\":\"arn:aws:bedrock-agentcore:$REGION:aws:tool/web-search.v1\"}]}"

if [ "$(aws iam list-access-keys --user-name "$IAM_USER" --query 'length(AccessKeyMetadata)' --output text)" != "0" ]; then
  echo "El usuario $IAM_USER ya tiene una clave; si la perdiste, elimínala en IAM y repite."
  exit 0
fi
read -r ID SECRET <<<"$(aws iam create-access-key --user-name "$IAM_USER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text)"
echo
echo "Listo. Copia estas líneas en el archivo .env (no las compartas) y reinicia la aplicación:"
echo
echo "WEB_SEARCH=on"
echo "WEB_SEARCH_REGION=$REGION"
echo "WEB_SEARCH_ACCESS_KEY_ID=$ID"
echo "WEB_SEARCH_SECRET_ACCESS_KEY=$SECRET"
