// Trello Card Exporter Content Script
// Runs in the context of trello.com/b/* pages.
// Equipment: JSZip library must be loaded before this script.

let isExporting = false;
let lastProgress = null;
let cachedBoardName = null;

// Helper to pause execution
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GET requests authenticated by the user's active session cookie
async function api(path) {
  const res = await fetch("/1/" + path, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      "Unauthorized. Please ensure you are logged into Trello."
    );
  }
  if (!res.ok) throw new Error("API failure (" + res.status + ") when accessing: " + path);
  return res.json();
}

// Fetch basic board details (cached)
async function getBoardDetails() {
  const m = location.pathname.match(/\/b\/([^/]+)/);
  if (!m) return null;
  const shortLink = m[1];
  
  if (cachedBoardName) {
    return { name: cachedBoardName, shortLink };
  }
  
  try {
    const board = await api("boards/" + shortLink + "?fields=name,shortLink");
    cachedBoardName = board.name;
    return board;
  } catch (err) {
    console.error("Error fetching board name:", err);
    return { name: "Trello Board", shortLink };
  }
}

// Format ISO date to DD/MM/YYYY HH:MM
const fmtData = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return (
    p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() +
    " " + p(d.getHours()) + ":" + p(d.getMinutes())
  );
};

const rotuloEtiqueta = (l) => l.name || l.color || "";

// Generic Blob download trigger
const baixarBlob = (blob, nome) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

// Text download trigger wrapping around baixarBlob
const baixar = (texto, nome, mime) => {
  const blob = new Blob(["\uFEFF" + texto], { type: mime + ";charset=utf-8" });
  baixarBlob(blob, nome);
};

// Send progress update to the popup
function sendProgress(step, status, progressPercent, count = 0) {
  lastProgress = { step, status, progressPercent, count };
  chrome.runtime.sendMessage({
    action: "PROGRESS",
    step,
    status,
    progressPercent,
    count
  }).catch(() => {
    // Ignore error if popup is closed
  });
}

// Run the core export logic
async function runExport(includeChecklists, includeClosed, includeImages) {
  const LIMITE = 1000;
  const PAUSA_MS = 250;
  
  try {
    isExporting = true;
    
    // 1. Identify board
    sendProgress("board", "Fetching board details...", 5);
    const boardDetails = await getBoardDetails();
    if (!boardDetails) {
      throw new Error("Could not identify board from the page URL.");
    }
    const boardId = boardDetails.shortLink; // shortLink resolves fine in the API
    
    // 2. Lists and members
    sendProgress("lists_members", "Fetching lists and members...", 10);
    const lists = await api("boards/" + boardId + "/lists?fields=name,pos");
    const listName = {};
    lists.forEach((l) => (listName[l.id] = l.name));

    const members = await api("boards/" + boardId + "/members?fields=fullName,username");
    const memberName = {};
    members.forEach((u) => (memberName[u.id] = u.fullName || u.username));

    // 3. Cards (paginated)
    sendProgress("cards", "Loading cards...", 20);
    const filtro = includeClosed ? "all" : "visible";
    // We add idShort and attachments to card fields queried
    const campos = "name,desc,due,dueComplete,idList,idMembers,labels,url,closed,shortLink,idShort";
    let cards = [];
    let before = "";
    
    while (true) {
      // Query Trello cards, requesting attachments details inside each card
      const url = "boards/" + boardId + "/cards/" + filtro +
        "?fields=" + campos + "&limit=" + LIMITE +
        "&attachments=true&attachment_fields=name,url,mimeType,isUpload" +
        (before ? "&before=" + before : "");
      const page = await api(url);
      cards = cards.concat(page);
      
      sendProgress("cards", `Loading cards (${cards.length} loaded)...`, 35, cards.length);
      
      if (page.length < LIMITE) break;
      before = page[page.length - 1].id;
      await sleep(PAUSA_MS);
    }

    // 4. Comments (paginated)
    sendProgress("comments", "Loading comments...", 50);
    const comentariosPorCartao = {};
    let beforeAct = "";
    let totalComentarios = 0;
    
    while (true) {
      const url = "boards/" + boardId + "/actions?filter=commentCard&limit=" + LIMITE +
        (beforeAct ? "&before=" + beforeAct : "");
      const page = await api(url);
      
      page.forEach((a) => {
        const cid = a.data && a.data.card && a.data.card.id;
        if (!cid) return;
        (comentariosPorCartao[cid] = comentariosPorCartao[cid] || []).push({
          data: a.date,
          autor: (a.memberCreator && (a.memberCreator.fullName || a.memberCreator.username)) || "(unknown)",
          texto: (a.data.text || "").trim(),
        });
        totalComentarios++;
      });

      sendProgress("comments", `Loading comments (${totalComentarios} loaded)...`, 60, totalComentarios);

      if (page.length < LIMITE) break;
      beforeAct = page[page.length - 1].id;
      await sleep(PAUSA_MS);
    }
    
    // Reverse comments to chronological order
    Object.values(comentariosPorCartao).forEach((arr) => arr.reverse());

    // 5. Checklists (optional)
    const checklistsPorCartao = {};
    if (includeChecklists) {
      sendProgress("checklists", "Loading checklists...", 70);
      const cls = await api(
        "boards/" + boardId + "/checklists?fields=name,idCard&checkItem_fields=name,state"
      );
      cls.forEach((cl) => {
        (checklistsPorCartao[cl.idCard] = checklistsPorCartao[cl.idCard] || []).push(cl);
      });
    }

    // 6. Formatting, organizing, and grouping attachments
    sendProgress("processing", "Formatting data...", 80);
    
    // Sort lists
    const posLista = {};
    lists.forEach((l, i) => (posLista[l.id] = i));
    cards.sort((a, b) => {
      const pa = posLista[a.idList] ?? 999, pb = posLista[b.idList] ?? 999;
      return pa - pb || a.name.localeCompare(b.name);
    });

    // Map and collect image attachments if enabled
    const imagesToDownload = [];
    const usedFilenames = new Set();
    
    cards.forEach((c) => {
      c.localImageNames = [];
      if (includeImages && c.attachments && c.attachments.length) {
        c.attachments.forEach((att) => {
          // We only fetch files uploaded directly to Trello to avoid CORS issues
          if (att.isUpload && att.mimeType && att.mimeType.startsWith("image/")) {
            const baseName = (att.name || "image.png").replace(/[^a-zA-Z0-9.\-_]/g, "_");
            let customFilename = `card_${c.idShort}_${baseName}`;
            let counter = 1;
            
            const extIndex = baseName.lastIndexOf(".");
            const nameWithoutExt = extIndex !== -1 ? baseName.substring(0, extIndex) : baseName;
            const ext = extIndex !== -1 ? baseName.substring(extIndex) : "";
            
            // Check for collision within zip folder
            while (usedFilenames.has(customFilename)) {
              customFilename = `card_${c.idShort}_${nameWithoutExt}_${counter}${ext}`;
              counter++;
            }
            usedFilenames.add(customFilename);
            c.localImageNames.push(customFilename);
            imagesToDownload.push({
              url: att.url,
              filename: customFilename
            });
          }
        });
      }
    });

    // 7. Assemble TXT file (English)
    const linhas = [];
    linhas.push("BOARD: " + boardDetails.name);
    linhas.push("Exported on: " + fmtData(new Date().toISOString()));
    linhas.push("Total cards: " + cards.length + " | Total comments: " + totalComentarios);
    
    let listaAtual = null;
    for (const c of cards) {
      if (c.idList !== listaAtual) {
        listaAtual = c.idList;
        linhas.push("\n\n" + "=".repeat(70));
        linhas.push("LIST: " + (listName[c.idList] || "(no list)"));
        linhas.push("=".repeat(70));
      }
      linhas.push("\n" + "-".repeat(50));
      linhas.push(`CARD #${c.idShort}: ${c.name}` + (c.closed ? "  [ARCHIVED]" : ""));
      linhas.push("URL: " + c.url);
      
      const membros = (c.idMembers || []).map((id) => memberName[id]).filter(Boolean).join(", ");
      if (membros) linhas.push("Members: " + membros);
      
      const etiquetas = (c.labels || []).map(rotuloEtiqueta).filter(Boolean).join(", ");
      if (etiquetas) linhas.push("Labels: " + etiquetas);
      
      if (c.due) {
        linhas.push("Due Date: " + fmtData(c.due) + (c.dueComplete ? " (completed)" : ""));
      }
      
      if (c.localImageNames && c.localImageNames.length) {
        linhas.push("Images: " + c.localImageNames.join(", "));
      }
      
      if (c.desc && c.desc.trim()) {
        linhas.push("Description:");
        linhas.push(c.desc.trim());
      }
      
      const cls = checklistsPorCartao[c.id] || [];
      if (cls.length) {
        linhas.push("Checklists:");
        cls.forEach((cl) => {
          linhas.push("  • " + cl.name);
          (cl.checkItems || []).forEach((it) =>
            linhas.push("     [" + (it.state === "complete" ? "x" : " ") + "] " + it.name)
          );
        });
      }
      
      const coms = comentariosPorCartao[c.id] || [];
      linhas.push("Comments (" + coms.length + "):");
      coms.forEach((cm) => {
        linhas.push("  [" + fmtData(cm.data) + "] " + cm.autor + ":");
        linhas.push("  " + cm.texto.replace(/\n/g, "\n  "));
      });
    }
    
    const slug = (boardDetails.name || "board").replace(/[^\w\-]+/g, "_").slice(0, 40);

    // 8. Assemble CSV file (English, 1 line per card)
    const esc = (v) => {
      v = (v == null ? "" : String(v));
      return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    
    // CSV Header in English
    const cab = ["List", "Card", "URL", "Members", "Labels", "Due Date", "Completed", "Archived", "Description", "Images", "Comments Count", "Comments"];
    const csv = [cab.join(";")];
    
    for (const c of cards) {
      const coms = comentariosPorCartao[c.id] || [];
      const comTxt = coms
        .map((cm) => "[" + fmtData(cm.data) + " " + cm.autor + "] " + cm.texto)
        .join("\n");
        
      csv.push([
        listName[c.idList] || "",
        `[#${c.idShort}] ${c.name}`,
        c.url,
        (c.idMembers || []).map((id) => memberName[id]).filter(Boolean).join(", "),
        (c.labels || []).map(rotuloEtiqueta).filter(Boolean).join(", "),
        c.due ? fmtData(c.due) : "",
        c.dueComplete ? "yes" : "",
        c.closed ? "yes" : "",
        (c.desc || "").trim(),
        (c.localImageNames || []).join(", "),
        coms.length,
        comTxt,
      ].map(esc).join(";"));
    }

    // 9. Downloads execution (ZIP if images are included and present, otherwise standard direct text files)
    if (includeImages && imagesToDownload.length > 0) {
      sendProgress("images", `Processing image downloads (0 of ${imagesToDownload.length})...`, 85);
      
      const zip = new JSZip();
      
      // Add data reports to ZIP root
      zip.file("trello_" + slug + ".txt", linhas.join("\n"));
      zip.file("trello_" + slug + ".csv", csv.join("\n"));
      
      const imgFolder = zip.folder("images");
      
      // Async loop to fetch all attachments as binary blobs
      for (let i = 0; i < imagesToDownload.length; i++) {
        const img = imagesToDownload[i];
        const progressPercentage = 85 + Math.floor((i / imagesToDownload.length) * 12);
        
        sendProgress("images", `Downloading image ${i + 1} of ${imagesToDownload.length}...`, progressPercentage, imagesToDownload.length);
        
        try {
          const imgRes = await fetch(img.url);
          if (!imgRes.ok) throw new Error("Status " + imgRes.status);
          const blob = await imgRes.blob();
          imgFolder.file(img.filename, blob);
        } catch (err) {
          console.error(`Failed to load attachment image: ${img.filename}`, err);
          // Write a failed log inside zip to notify user
          imgFolder.file(`${img.filename}_failed.txt`, `Could not download this image from Trello. Original URL: ${img.url}`);
        }
        await sleep(50); // Minor pause between download fetches
      }
      
      sendProgress("zip", "Creating ZIP file...", 98);
      const zipBlob = await zip.generateAsync({ type: "blob" });
      
      baixarBlob(zipBlob, "trello_" + slug + ".zip");
      
    } else {
      // Fallback: Individual downloads for lightweight txt + csv export
      baixar(linhas.join("\n"), "trello_" + slug + ".txt", "text/plain");
      baixar(csv.join("\n"), "trello_" + slug + ".csv", "text/csv");
    }

    sendProgress("done", "Export completed successfully!", 100);
    
    chrome.runtime.sendMessage({
      action: "COMPLETE",
      cardsCount: cards.length,
      commentsCount: totalComentarios
    }).catch(() => {});
    
  } catch (err) {
    console.error("Error in Trello export:", err);
    sendProgress("error", "Error: " + err.message, 100);
    chrome.runtime.sendMessage({
      action: "ERROR",
      message: err.message
    }).catch(() => {});
  } finally {
    isExporting = false;
    lastProgress = null;
  }
}

// Listen for messages from the extension popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_BOARD_INFO") {
    getBoardDetails().then((board) => {
      sendResponse({
        isBoardPage: !!board,
        boardName: board ? board.name : null,
        isExporting,
        lastProgress
      });
    });
    return true; // Keep message channel open for async response
  }
  
  if (request.action === "START_EXPORT") {
    if (!isExporting) {
      runExport(request.includeChecklists, request.includeClosed, request.includeImages);
      sendResponse({ status: "started" });
    } else {
      sendResponse({ status: "already_running", lastProgress });
    }
    return true;
  }
});
