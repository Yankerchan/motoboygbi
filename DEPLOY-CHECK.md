# DEPLOY-CHECK — antes de subir no Render

## O erro mais comum: "Cannot GET /"
Se ao abrir o endereço do Render aparecer `Cannot GET /`, o servidor subiu mas não achou a página inicial. Isso acontece quando os arquivos não estão no lugar certo no GitHub.

## O certo: arquivos na RAIZ do repositório
Na página inicial do repositório `motoboy-guanambi` no GitHub, tem que aparecer direto:
```
server.js
package.json
render.yaml
README.md
public/
  index.html
  manifest.json
  sw.js
  icon-192.png
  icon-512.png
```

## O errado: NÃO faça assim
- ❌ Subir só o arquivo `.zip` — o Render não extrai zip.
- ❌ Subir tudo dentro de uma subpasta `motoboy-guanambi-servidor/` — o Render procura o `server.js` na raiz e não acha.
- ❌ Subir o `index.html` solto na raiz sem a pasta `public/` — esta versão do servidor aceita o `index.html` na raiz como reserva, mas o certo é ele dentro de `public/`.

## Como subir certo
1. Extraia o zip no computador.
2. No GitHub, no repositório `motoboy-guanambi`, clique em **Add file → Upload files**.
3. Arraste os arquivos soltos (`server.js`, `package.json`, `render.yaml`, `README.md`) e a pasta `public/` inteira.
4. Clique em **Commit changes**.
5. No Render, no serviço, clique em **Manual Deploy → Clear build cache & deploy**.

## Como conferir se deu certo
- O log do Render deve mostrar `Página encontrada e em uso: .../public/index.html` (ou `.../index.html`, se estiver na raiz).
- Ao abrir o endereço, deve aparecer a tela de entrar/criar conta do Motoboy Guanambi.
- Para conferir o PWA: `https://SEU-ENDERECO/manifest.json` deve abrir o arquivo do manifesto, e o navegador deve oferecer instalar o app.
