# Configurar o acesso ao Google Drive (uma única vez)

Para o sistema poder salvar no Google Drive, o Google exige um **ID do cliente OAuth**. Ele é criado de
graça no Google Cloud, leva cerca de 10 minutos e é feito uma única vez. O ID do cliente **não é senha**:
ele apenas identifica o sistema para o Google.

Use, de preferência, a conta Google da escola.

## 1. Criar o projeto
1. Acesse <https://console.cloud.google.com/> e entre com a conta Google.
2. No topo, clique no seletor de projetos → **Novo projeto**. Nome: `Grade Horaria EMEF`. Clique em **Criar**
   e, depois, selecione o projeto criado.

## 2. Ativar a API do Google Drive
1. Acesse <https://console.cloud.google.com/apis/library/drive.googleapis.com>.
2. Clique em **Ativar**.

## 3. Configurar a tela de consentimento
1. Acesse <https://console.cloud.google.com/auth/overview> (menu **APIs e serviços → Tela de consentimento OAuth**)
   e clique em **Começar**.
2. Nome do app: `Grade Horária EMEF Oliveira Viana`; e-mail de suporte: o seu. Avance.
3. Público: **Externo**. Avance, informe o e-mail de contato e conclua.
4. Em **Público** (*Audience*), clique em **Publicar app** → **Confirmar** (status “Em produção”).
   O sistema usa apenas a permissão `drive.file` (acesso somente aos arquivos que ele mesmo cria), que o
   Google classifica como não sensível: não é preciso enviar o app para verificação.

## 4. Criar o ID do cliente
1. Acesse <https://console.cloud.google.com/auth/clients> (menu **Clientes**) → **Criar cliente**.
2. Tipo de aplicativo: **Aplicativo da Web**. Nome: `Grade Horária`.
3. Em **Origens JavaScript autorizadas**, adicione os três endereços abaixo (um por linha, exatamente assim):
   - `https://marcioalbinods.github.io`
   - `http://127.0.0.1:8000`
   - `http://localhost:8000`
4. Deixe **URIs de redirecionamento autorizados** em branco e clique em **Criar**.
5. Copie o **ID do cliente** (termina em `.apps.googleusercontent.com`).

## 5. Colocar o ID no sistema
Envie o ID do cliente para quem mantém o sistema, para que ele fique gravado no código e funcione em todos
os computadores. Enquanto isso, também é possível colá-lo em **Configurações e backups → ☁ Google Drive →
Alterar o ID do cliente** (vale só para aquele navegador).

## Dúvidas
- **“Acesso bloqueado” / “app não verificado”**: confira se o app foi publicado (passo 3.4). Se aparecer
  “O Google não verificou este app”, clique em **Avançado → Acessar Grade Horária**.
- **“origin_mismatch”**: o endereço usado não está na lista do passo 4.3.
- **A janela de login não abre**: permita pop-ups para o site no navegador.
