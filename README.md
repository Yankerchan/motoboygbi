# Motoboy Guanambi — servidor próprio

App de chamados de entrega para motoboys e empresas de Guanambi, Bahia.
A empresa chama o motoboy pelo app, o motoboy aceita, retira e entrega.

## O que tem
- Dois perfis: **empresa** (nome, WhatsApp, ramo, endereço) e **motoboy** (nome, WhatsApp, placa, CNH) — cada um cria a própria conta com PIN
- Empresa: criar chamado (retirada, endereço de entrega, taxa, valor do pedido, cobrar na entrega), acompanhar o status em tempo real, ligar para o motoboy no WhatsApp e avaliar com estrelas
- Motoboy: botão grande de online/offline, chamados abertos com a taxa em destaque, aceitar, marcar retirada e entrega, ganhos de hoje e dos últimos 7 dias
- Status do chamado: aguardando → aceito → retirado → entregue
- Atualização em tempo real (WebSocket) e lista de motoboys cadastrados com avaliação
- **Mapa estilo Google Maps (Leaflet + OpenStreetMap, grátis, sem chave):** mostra sua posição, os motoboys online, os pontos de retirada e entrega, e a rota pelas ruas entre eles. Dá para tocar no mapa para marcar retirada/entrega ou buscar o endereço na lupa.
- **Chamado para o motoboy mais próximo:** com o GPS ligado, o chamado toca primeiro só no motoboy online mais perto da retirada, com som e vibração. Se ele não responder em 30 segundos (ou recusar), o chamado passa para o próximo mais próximo, e assim por diante. A empresa vê na tela quem está sendo chamado e a ordem da fila.
- **Instalável no celular (PWA)**: manifest, service worker e ícone — vira um app na tela inicial

## Instalar no celular
Depois que o app estiver no ar no Render (endereço `https://...onrender.com`):
- **Android (Chrome):** abra o endereço, toque no menu **⋮** e em **Instalar app** (ou **Adicionar à tela inicial**). O app passa a abrir em tela cheia, como um aplicativo, com o ícone na tela inicial.
- **iPhone (Safari):** abra o endereço, toque em **Compartilhar** e em **Adicionar à Tela de Início**.
- O app precisa ser aberto pelo endereço com `https://` para instalar — no Render já é assim.

## Rodar no seu computador
```bash
cd motoboy-guanambi-servidor
npm install
node server.js
```
Abra http://localhost:3000 no navegador.

## Hospedar grátis no Render (passo a passo)
1. Crie uma conta em https://render.com (grátis) e confirme o e-mail.
2. Suba esta pasta para um repositório no GitHub (veja o `DEPLOY-CHECK.md` — os arquivos precisam estar na raiz do repositório, não só o `.zip`):
   - No GitHub, crie um repositório novo chamado `motoboy-guanambi`.
   - Envie todos os arquivos desta pasta (`server.js`, `package.json`, `render.yaml`, a pasta `public/`, `README.md`).
3. No Render, clique em **New + → Web Service** e escolha o repositório `motoboy-guanambi`.
4. Preencha:
   - **Name:** `motoboy-guanambi`
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** `Free`
5. Clique em **Create Web Service** e espere o deploy terminar.
6. O Render vai mostrar um endereço, parecido com `https://motoboy-guanambi.onrender.com`. Esse é o endereço do seu app. Guarde-o: é ele que você manda para as empresas e para os motoboys.

> O plano gratuito do Render "dorme" depois de um tempo sem uso: a primeira pessoa a abrir pode esperar uns 30–60 segundos até o servidor acordar. Isso é normal no plano grátis.

## GPS e o chamado para o mais próximo
- **Permissão de localização:** o motoboy precisa permitir o GPS no navegador (o app pede ao ficar online). Sem GPS, o chamado volta ao modo antigo: todos os motoboys online veem o chamado ao mesmo tempo.
- **Como funciona:** enquanto online, o app envia a posição do motoboy ao servidor a cada poucos segundos. Quando a empresa cria um chamado com o ponto de retirada marcado no mapa (ou buscado na lupa), o servidor calcula a distância de cada motoboy online até a retirada e toca primeiro só no mais próximo.
- **Toque de 30 segundos:** o motoboy chamado ouve um som, o celular vibra e aparece uma tela grande com os dados do pedido e os botões Aceitar / Recusar. Se não responder em 30 segundos, o chamado passa automaticamente para o próximo mais próximo. A empresa acompanha na tela quem está sendo chamado e a posição na fila.
- **Mapa:** usa o OpenStreetMap (grátis, sem chave, visual parecido com o Google Maps). Os azulejos do mapa e a rota pelas ruas precisam de internet. A rota é calculada pelo OSRM (grátis); se ele falhar, o app desenha uma linha reta entre retirada e entrega.
- **Limitação:** notificação push com o app fechado ainda não está incluída — o toque funciona com o app aberto (ou instalado como PWA em segundo plano no Android).

## Como a empresa e o motoboy entram
1. A empresa abre o endereço do Render no celular, cria a conta como **Empresa** (nome, WhatsApp, ramo, endereço e PIN).
2. O motoboy abre o mesmo endereço, cria a conta como **Motoboy** (nome, WhatsApp, placa, CNH e PIN) e liga o botão **online**.
3. A empresa toca em **Chamar motoboy**, informa retirada, entrega, taxa e valor do pedido.
4. O motoboy vê o chamado, aceita, marca **Já retirei o pedido** e depois **Entrega concluída**.
5. A empresa avalia o motoboy com estrelas ao final.

## Login não entra?
- **A conta tem que ser criada no link ao vivo** (por exemplo, `https://motoboygbi.onrender.com`). Contas criadas no protótipo do Muse **não** existem nesse servidor — crie a conta lá, com nome, WhatsApp e PIN.
- **"Esse WhatsApp não está cadastrado neste servidor"**: a conta não existe nesse servidor. Toque em "Criar conta com esse WhatsApp", escolha Empresa ou Motoboy, complete o nome e o PIN e toque em "Criar minha conta".
- **"PIN incorreto"**: confira os 4 a 6 números. Não há redefinição de PIN (por segurança, qualquer um poderia tomar a conta). Se o WhatsApp não é o seu, corrija o número.
- **A conta sumiu depois de um tempo?** No Render gratuito, o arquivo `data.json` pode ser apagado quando o serviço reinicia ou dorme. Nesse caso, crie a conta de novo no link ao vivo — é a mesma tela de cadastro.
- **Para entrar, não precisa escolher Empresa ou Motoboy** — só WhatsApp e PIN. A escolha do perfil só é preciso para criar a conta.

## Limitação importante
Os dados (contas, chamados e avaliações) ficam salvos no arquivo `data.json`, dentro do servidor. No plano gratuito do Render, esse arquivo pode ser apagado quando o serviço reinicia. Para guardar tudo para sempre, o próximo passo é trocar o `data.json` por um banco de dados (por exemplo, o PostgreSQL gratuito do próprio Render).

## Arquivos
- `server.js` — servidor (Express + WebSocket) e API
- `package.json` — dependências e comando de início
- `render.yaml` — configuração do deploy no Render
- `public/index.html` — o app inteiro (tela única), com mapa Leaflet + OpenStreetMap, GPS e toque de chamado
- `public/manifest.json` — dados do app instalável (PWA)
- `public/sw.js` — service worker (abre a casca do app offline)
- `public/icon-192.png` e `public/icon-512.png` — ícones do app
- `data.json` — criado sozinho na primeira execução, com os dados
