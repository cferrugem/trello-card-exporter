// Trello Card Exporter Popup Logic

document.addEventListener("DOMContentLoaded", () => {
  const viewNotTrello = document.getElementById("view-not-trello");
  const viewBoardExport = document.getElementById("view-board-export");
  const boardNameEl = document.getElementById("board-name");
  const chkChecklists = document.getElementById("chk-checklists");
  const chkArchived = document.getElementById("chk-archived");
  const chkImages = document.getElementById("chk-images");
  
  const btnExport = document.getElementById("btn-export");
  const btnOpenTrello = document.getElementById("btn-open-trello");
  
  const progressSection = document.getElementById("progress-section");
  const progressStatus = document.getElementById("progress-status");
  const progressPercent = document.getElementById("progress-percent");
  const progressBar = document.getElementById("progress-bar");
  
  const statCards = document.getElementById("stat-cards");
  const statComments = document.getElementById("stat-comments");
  const completionBox = document.getElementById("completion-box");

  let activeTabId = null;

  // Initialize: Check active tab
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const activeTab = tabs[0];
    if (!activeTab) return;
    activeTabId = activeTab.id;

    const isTrelloBoard = activeTab.url && activeTab.url.includes("trello.com/b/");
    if (!isTrelloBoard) {
      viewNotTrello.classList.remove("hidden");
      viewBoardExport.classList.add("hidden");
      return;
    }

    viewNotTrello.classList.add("hidden");
    viewBoardExport.classList.remove("hidden");

    // Fetch board info from content script
    checkBoardStatus();
  });

  // Check if content script is loaded, and ask for board info
  function checkBoardStatus() {
    chrome.tabs.sendMessage(activeTabId, { action: "GET_BOARD_INFO" }, (response) => {
      // If content script is not loaded (e.g. freshly installed extension on an already open page)
      if (chrome.runtime.lastError || !response) {
        boardNameEl.textContent = "Injecting exporter...";
        
        // Dynamically inject content.js on-demand (requires scripting permission)
        chrome.scripting.executeScript({
          target: { tabId: activeTabId },
          files: ["jszip.min.js", "content.js"]
        }, () => {
          if (chrome.runtime.lastError) {
            console.error("Error injecting script:", chrome.runtime.lastError);
            boardNameEl.textContent = "Please reload Trello page";
            btnExport.disabled = true;
            return;
          }
          
          // Re-try sending message after injection
          setTimeout(() => {
            chrome.tabs.sendMessage(activeTabId, { action: "GET_BOARD_INFO" }, (secondResponse) => {
              if (secondResponse && secondResponse.isBoardPage) {
                updateBoardUI(secondResponse);
              } else {
                boardNameEl.textContent = "Please reload page";
                btnExport.disabled = true;
              }
            });
          }, 200);
        });
      } else {
        updateBoardUI(response);
      }
    });
  }

  // Populate UI with board information and current status
  function updateBoardUI(data) {
    boardNameEl.textContent = data.boardName || "Trello Board";
    btnExport.disabled = false;

    if (data.isExporting) {
      btnExport.disabled = true;
      progressSection.classList.remove("hidden");
      completionBox.classList.add("hidden");
      
      if (data.lastProgress) {
        updateProgressUI(data.lastProgress);
      }
    }
  }

  // Update progress bar and numerical counts
  function updateProgressUI(progress) {
    progressStatus.textContent = progress.status;
    progressPercent.textContent = `${progress.progressPercent}%`;
    progressBar.style.width = `${progress.progressPercent}%`;

    if (progress.step === "cards") {
      statCards.textContent = progress.count;
    } else if (progress.step === "comments") {
      statComments.textContent = progress.count;
    } else if (progress.step === "done") {
      // Completed during this session
      progressBar.classList.remove("progress-bar-error");
    }
  }

  // Trigger export in the content script
  btnExport.addEventListener("click", () => {
    btnExport.disabled = true;
    progressSection.classList.remove("hidden");
    completionBox.classList.add("hidden");
    
    // Reset stats
    progressBar.style.width = "0%";
    progressBar.classList.remove("progress-bar-error");
    progressStatus.textContent = "Starting...";
    progressPercent.textContent = "0%";
    statCards.textContent = "0";
    statComments.textContent = "0";

    chrome.tabs.sendMessage(activeTabId, {
      action: "START_EXPORT",
      includeChecklists: chkChecklists.checked,
      includeClosed: chkArchived.checked,
      includeImages: chkImages.checked
    }, (response) => {
      if (chrome.runtime.lastError || !response) {
        console.error("Failed to start export:", chrome.runtime.lastError);
        showError("Communication failed. Please reload the page.");
      }
    });
  });

  // Listen for progress / complete messages from content script
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "PROGRESS") {
      updateProgressUI(message);
    } else if (message.action === "COMPLETE") {
      btnExport.disabled = false;
      progressStatus.textContent = "Download complete!";
      progressPercent.textContent = "100%";
      progressBar.style.width = "100%";
      
      statCards.textContent = message.cardsCount;
      statComments.textContent = message.commentsCount;
      
      completionBox.classList.remove("hidden");
    } else if (message.action === "ERROR") {
      btnExport.disabled = false;
      showError(message.message);
    }
  });

  // Show error state in the progress bar
  function showError(msg) {
    progressStatus.textContent = msg;
    progressBar.style.width = "100%";
    progressBar.style.backgroundColor = "var(--color-danger)";
    progressBar.style.backgroundImage = "none";
    progressPercent.textContent = "Error";
  }

  // "Go to Trello" action
  btnOpenTrello.addEventListener("click", () => {
    chrome.tabs.create({ url: "https://trello.com" });
  });
});
