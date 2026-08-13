const msg = document.getElementById("msg");
const btn = document.getElementById("grantBtn");

btn.addEventListener("click", async () => {
  msg.textContent = "Requesting microphone…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    msg.innerHTML = "<b>Microphone enabled.</b> Closing this tab — go back to the Chatterbox drawer and click Record.";
    chrome.runtime.sendMessage({ type: "mic-granted" });
    // Close this tab automatically.
    chrome.tabs.getCurrent((tab) => {
      if (tab) setTimeout(() => chrome.tabs.remove(tab.id), 1200);
    });
  } catch (e) {
    msg.innerHTML =
      "Couldn't get the microphone (" +
      (e && e.name ? e.name : "error") +
      "). Check Windows mic privacy settings and that Chrome is allowed, then try again.";
  }
});
