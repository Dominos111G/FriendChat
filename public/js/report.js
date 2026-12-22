export function initReportControls() {
  const reportButton = document.getElementById("ReportButton");
  const dialog = document.getElementById("reportDialog");
  const form = document.getElementById("reportForm");
  const typeSelect = document.getElementById("reportType");
  const customTypeField = document.getElementById("customTypeField");
  const customTypeInput = document.getElementById("customType");
  const message = document.getElementById("reportMessage");
  let roomId = null;
  let socketId = null;
  let connectionId = null;
  let categoriesLoaded = false;

  function updateCustomTypeField() {
    const isCustom = typeSelect.value === "Other";
    customTypeField.hidden = !isCustom;
    customTypeInput.required = isCustom;
    if (!isCustom) customTypeInput.value = "";
  }

  function setRoomId(activeRoomId, activeSocketId, activeConnectionId) {
    const nextRoomId = activeRoomId || null;
    if (roomId !== nextRoomId) {
      form?.reset();
      updateCustomTypeField();
      if (!nextRoomId && dialog?.open) dialog.close();
    }
    roomId = nextRoomId;
    socketId = nextRoomId ? activeSocketId : null;
    connectionId = nextRoomId ? activeConnectionId : null;
    if (reportButton) reportButton.disabled = !(roomId && socketId && connectionId);
  }

  function openReport() {
    if (!roomId || !dialog) return;
    form.querySelector('[type="submit"]').disabled = !categoriesLoaded;
    message.textContent = "";
    dialog.showModal();
  }

  async function submitReport(event) {
    event.preventDefault();
    if (!categoriesLoaded) {
      message.textContent = "Report categories are still loading.";
      return;
    }
    if (!roomId || !socketId || !connectionId) {
      message.textContent = "You are not in an active chat.";
      return;
    }

    const submitButton = form.querySelector('[type="submit"]');
    submitButton.disabled = true;
    const payload = {
      roomId,
      reporterSocketId: socketId,
      reporterConnectionId: connectionId,
      type: typeSelect.value,
      customType: customTypeInput.value,
      comment: document.getElementById("reportComment").value
    };

    try {
      const response = await fetch("/api/report/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!result?.success) throw new Error(result?.message || "Could not submit report.");
      form.reset();
      updateCustomTypeField();
      message.textContent = "Report submitted.";
    } catch (error) {
      message.textContent = error.message;
      submitButton.disabled = false;
    }
  }

  // Loads server-approved reasons and supports both current and legacy API keys.
  async function loadReportCategories() {
    if (!typeSelect) return;
    try {
      const response = await fetch("/api/report/helper", {
        credentials: "same-origin",
        headers: { "Accept": "application/json" }
      });
      if (!response.ok) throw new Error("Could not load report reasons.");
      const result = await response.json();
      const categories = Array.isArray(result?.types)
        ? result.types
        : Array.isArray(result?.reasons)
          ? result.reasons
          : [];

      typeSelect.replaceChildren();
      if (!categories.length) throw new Error("No report categories are available.");
      for (const category of categories) {
        if (typeof category !== "string" || !category.trim()) continue;
        const option = document.createElement("option");
        option.value = category;
        option.textContent = category;
        typeSelect.appendChild(option);
      }
      if (!typeSelect.options.length) throw new Error("No report categories are available.");
      categoriesLoaded = true;
      if (form) form.querySelector('[type="submit"]').disabled = false;
      updateCustomTypeField();
    } catch (error) {
      categoriesLoaded = false;
      if (form) form.querySelector('[type="submit"]').disabled = true;
      typeSelect.replaceChildren();
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Could not load categories";
      typeSelect.appendChild(option);
      console.error("Could not load report reasons:", error);
    }
  }

  void loadReportCategories();

  typeSelect?.addEventListener("change", updateCustomTypeField);
  reportButton?.addEventListener("click", openReport);
  form?.addEventListener("submit", submitReport);
  document.getElementById("cancelReport")?.addEventListener("click", () => dialog?.close());
  return { setRoomId };
}
