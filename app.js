let baseDoencas = [];

// Utilitários UTF-8 seguros para Base64 (evita erros com acentos no GitHub API)
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach(b => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, ""));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function arquivoParaBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Navegação entre abas
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn, .tab-content").forEach(el => el.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

// Configurações locais
function getConfig() {
  return {
    owner: localStorage.getItem("vet_owner") || "",
    repo: localStorage.getItem("vet_repo") || "",
    ghToken: localStorage.getItem("vet_gh_token") || "",
    geminiKey: localStorage.getItem("vet_gemini_key") || ""
  };
}

function carregarConfigUI() {
  const c = getConfig();
  document.getElementById("cfg-owner").value = c.owner;
  document.getElementById("cfg-repo").value = c.repo;
  document.getElementById("cfg-gh-token").value = c.ghToken;
  document.getElementById("cfg-gemini-key").value = c.geminiKey;
}

document.getElementById("btn-salvar-cfg").addEventListener("click", () => {
  localStorage.setItem("vet_owner", document.getElementById("cfg-owner").value.trim());
  localStorage.setItem("vet_repo", document.getElementById("cfg-repo").value.trim());
  localStorage.setItem("vet_gh_token", document.getElementById("cfg-gh-token").value.trim());
  localStorage.setItem("vet_gemini_key", document.getElementById("cfg-gemini-key").value.trim());
  document.getElementById("status-cfg").textContent = "Configurações salvas localmente!";
});

// 1. CARREGAR BASE DO GITHUB
async function carregarBase() {
  try {
    const res = await fetch(`./dados/doencas.json?t=${Date.now()}`);
    if (!res.ok) throw new Error("Arquivo dados/doencas.json não encontrado.");
    baseDoencas = await res.json();
    renderizarAtlas();
  } catch (err) {
    document.getElementById("lista-doencas").innerHTML =
      `<div class="card"><p>Erro ao carregar base: ${err.message}</p></div>`;
  }
}

function renderizarAtlas() {
  const termo = document.getElementById("busca").value.toLowerCase();
  const especie = document.getElementById("filtro-especie").value;
  const container = document.getElementById("lista-doencas");

  const filtradas = baseDoencas.filter(d => {
    const matchEspecie = !especie || d.especie === especie;
    const texto = `${d.nome} ${d.sistema} ${d.achados_macro} ${d.confirmacao}`.toLowerCase();
    return matchEspecie && texto.includes(termo);
  });

  container.innerHTML = filtradas.map(d => `
    <article class="card">
      ${d.imagem ? `<img class="thumb" src="${d.imagem}" alt="${d.nome}" />` : ""}
      <div>
        <span class="badge">${d.especie}</span>
        <span class="badge">${d.sistema}</span>
      </div>
      <h3>${d.nome}</h3>
      <p><strong>Achados Macro:</strong> ${d.achados_macro}</p>
      <p><strong>Diferenciais:</strong> ${(d.diferenciais || []).join(", ")}</p>
      <p><strong>Confirmação:</strong> ${d.confirmacao || "-"}</p>
    </article>
  `).join("") || `<p>Nenhum registro encontrado.</p>`;
}

document.getElementById("busca").addEventListener("input", renderizarAtlas);
document.getElementById("filtro-especie").addEventListener("change", renderizarAtlas);
document.getElementById("btn-recarregar").addEventListener("click", carregarBase);

// 2. RECONHECIMENTO MACROSCÓPICO POR FOTO (GEMINI VISION)
document.getElementById("foto-input").addEventListener("change", e => {
  const file = e.target.files[0];
  const img = document.getElementById("foto-preview");
  if (file) {
    img.src = URL.createObjectURL(file);
    img.classList.remove("hidden");
  }
});

document.getElementById("btn-analisar").addEventListener("click", async () => {
  const { geminiKey } = getConfig();
  const file = document.getElementById("foto-input").files[0];
  const box = document.getElementById("resultado-ia");

  if (!geminiKey) return alert("Configure sua Chave de API Gemini na aba Configurações.");
  if (!file) return alert("Selecione ou tire uma foto da lesão macroscópica.");

  box.classList.remove("hidden");
  box.textContent = "Analisando achados macroscópicos...";

  try {
    const base64Img = await arquivoParaBase64(file);
    const especie = document.getElementById("foto-especie").value;
    const orgao = document.getElementById("foto-orgao").value || "Não informado";
    const contexto = document.getElementById("foto-contexto").value || "Sem contexto adicional";
    const nomesBase = baseDoencas.map(d => d.nome).join(", ");

    const prompt = `Você é um patologista e clínico veterinário auxiliando em estudo acadêmico.
Analise a imagem macroscópica enviada.
- Espécie: ${especie}
- Órgão/Tecido: ${orgao}
- Contexto: ${contexto}
- Doenças já cadastradas no nosso atlas: ${nomesBase}

Responda de forma objetiva e técnica em português com:
1. DESCRIÇÃO MACROSCÓPICA (cor, forma, bordas, superfície, distribuição, presença de exsudato/necrose/hemorragia).
2. PRINCIPAIS DIAGNÓSTICOS DIFERENCIAIS (liste de 3 a 5 hipóteses em ordem de compatibilidade, destacando se alguma já consta no atlas).
3. EXAMES CONFIRMATÓRIOS INDICADOS (ex: citologia, histopatológico, raspado, cultura, PCR).
4. PONTOS DE ESTUDO (o que observar na clínica ou necropsia para diferenciar as hipóteses).`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: prompt },
              { inline_data: { mime_type: file.type, data: base64Img } }
            ]
          }]
        })
      }
    );

    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || "Erro na API de Visão.");
    box.textContent = data.candidates[0].content.parts[0].text;
  } catch (err) {
    box.textContent = `Erro na análise: ${err.message}`;
  }
});

// 3. INSERIR NOVO CONTEÚDO DIRETO NO GITHUB VIA API
document.getElementById("form-cadastro").addEventListener("submit", async e => {
  e.preventDefault();
  const { owner, repo, ghToken } = getConfig();
  const status = document.getElementById("status-cadastro");

  if (!owner || !repo || !ghToken) {
    return alert("Preencha Usuário, Repositório e Token do GitHub na aba Configurações.");
  }

  status.textContent = "Enviando para o GitHub...";
  const headers = {
    Authorization: `Bearer ${ghToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json"
  };

  try {
    let caminhoImagem = "";
    const fotoFile = document.getElementById("cad-foto").files[0];

    // Se houver foto, faz upload primeiro na pasta imagens/
    if (fotoFile) {
      const ext = fotoFile.name.split(".").pop();
      const nomeArquivo = `macro_${Date.now()}.${ext}`;
      caminhoImagem = `imagens/${nomeArquivo}`;
      const imgB64 = await arquivoParaBase64(fotoFile);

      const upImg = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${caminhoImagem}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: `Adiciona imagem macro: ${nomeArquivo}`,
          content: imgB64
        })
      });
      if (!upImg.ok) throw new Error("Falha ao enviar imagem para o GitHub.");
    }

    // Busca o dados/doencas.json atual para obter o SHA obrigatório do GitHub
    const urlJson = `https://api.github.com/repos/${owner}/${repo}/contents/dados/doencas.json`;
    const getRes = await fetch(urlJson, { headers });
    if (!getRes.ok) throw new Error("Não foi possível ler dados/doencas.json no repositório.");
    const fileData = await getRes.json();
    const listaAtual = JSON.parse(base64ToUtf8(fileData.content));

    const novoItem = {
      id: `vet-${Date.now()}`,
      nome: document.getElementById("cad-nome").value.trim(),
      especie: document.getElementById("cad-especie").value,
      sistema: document.getElementById("cad-sistema").value.trim(),
      achados_macro: document.getElementById("cad-macro").value.trim(),
      diferenciais: document.getElementById("cad-dif").value.split(",").map(s => s.trim()).filter(Boolean),
      confirmacao: document.getElementById("cad-conf").value.trim(),
      imagem: caminhoImagem
    };

    listaAtual.push(novoItem);

    // Faz o commit atualizando o JSON
    const putRes = await fetch(urlJson, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message: `Adiciona doença: ${novoItem.nome}`,
        content: utf8ToBase64(JSON.stringify(listaAtual, null, 2)),
        sha: fileData.sha
      })
    });

    if (!putRes.ok) throw new Error("Falha ao atualizar dados/doencas.json.");

    status.textContent = "Salvo no GitHub com sucesso! O GitHub Pages atualizará em ~1 minuto.";
    e.target.reset();
    baseDoencas = listaAtual;
    renderizarAtlas();
  } catch (err) {
    status.textContent = `Erro: ${err.message}`;
  }
});

carregarConfigUI();
carregarBase();
