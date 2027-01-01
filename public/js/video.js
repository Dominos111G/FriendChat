import { initSocket } from "/js/socket.js";
import { initReportControls } from "/js/report.js";

const socket = initSocket();
const reportControls = initReportControls();
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const statusMessage = document.getElementById("videoStatus");
const startButton = document.getElementById("StartButton");
const microphoneButton = document.getElementById("MicrophoneButton");
const remoteVideoName = document.getElementById("remoteVideoName");
const partnerDetails = document.getElementById("partnerDetails");

const peerConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
};
const CONNECTION_TIMEOUT_MS = 30000;
const DISCONNECT_GRACE_PERIOD_MS = 10000;

let localStream = null;
let peerConnection = null;
let pendingCandidates = [];
let isSearching = false;
let isPaired = false;
let mediaRequest = null;
let connectionTimeout = null;

function setStatus(message) {
  statusMessage.textContent = message;
}

function updateMediaButtons() {
  const hasAudio = Boolean(localStream?.getAudioTracks().length);
  microphoneButton.disabled = !hasAudio;
  microphoneButton.textContent = localStream?.getAudioTracks().some(track => track.enabled)
    ? "Mute microphone"
    : "Unmute microphone";
}

function updateStartButton() {
  startButton.textContent = isSearching
    ? "Cancel search"
    : isPaired
      ? "Leave Chat"
      : hasRequiredMedia()
        ? "New Chat"
        : "Turn On Camera";
}

function clearConnectionTimeout() {
  if (connectionTimeout !== null) {
    clearTimeout(connectionTimeout);
    connectionTimeout = null;
  }
}

function scheduleConnectionFailure(message, delay = CONNECTION_TIMEOUT_MS) {
  clearConnectionTimeout();
  connectionTimeout = setTimeout(() => {
    connectionTimeout = null;
    if (!isPaired || peerConnection?.connectionState === "connected") return;
    endChat();
    setStatus(message);
  }, delay);
}

function hasRequiredMedia() {
  const hasLiveTrack = kind => localStream?.getTracks().some(track =>
    track.kind === kind && track.readyState === "live"
  );
  return Boolean(hasLiveTrack("video") && hasLiveTrack("audio"));
}

function closePeerConnection() {
  if (!peerConnection) return;

  peerConnection.onicecandidate = null;
  peerConnection.ontrack = null;
  peerConnection.onconnectionstatechange = null;
  peerConnection.close();
  peerConnection = null;
  pendingCandidates = [];
}

function clearRemoteMedia() {
  closePeerConnection();
  remoteVideo.srcObject = null;
  updateMediaButtons();
}

function endChat(notifyServer = true) {
  const wasActive = isSearching || isPaired;
  clearConnectionTimeout();
  if (notifyServer && socket.connected) {
    socket.emit("leave");
  }
  isSearching = false;
  isPaired = false;
  reportControls.setRoomId(null);
  clearRemoteMedia();
  clearPartnerDetails();
  if (wasActive) playSound("leave");
  updateStartButton();
}

function displayValue(value) {
  const text = value == null ? "" : String(value).trim();
  return text && text !== "-" ? text : "-";
}

function createPartnerDetailsGrid(values, detailsHidden = false) {
  const detailsGrid = document.createElement("div");
  detailsGrid.className = "partner-detail-grid";
  for (const [label, value] of values) {
    const card = document.createElement("div");
    card.className = "partner-detail-card";
    const labelElement = document.createElement("span");
    labelElement.className = "partner-detail-label";
    labelElement.textContent = label;
    const valueElement = document.createElement("span");
    valueElement.className = "partner-detail-value";
    valueElement.textContent = detailsHidden ? "[hidden]" : value;
    if (detailsHidden) valueElement.classList.add("hiddenPartnerDetail");
    card.append(labelElement, valueElement);
    detailsGrid.appendChild(card);
  }
  return detailsGrid;
}

function renderPartnerDetails(title, values, detailsHidden = false) {
  partnerDetails.replaceChildren();
  const heading = document.createElement("h4");
  heading.textContent = title;
  partnerDetails.appendChild(heading);
  partnerDetails.appendChild(createPartnerDetailsGrid(values, detailsHidden));
  partnerDetails.hidden = false;
}

function clearPartnerDetails() {
  remoteVideoName.textContent = "Guest Video";
  renderPartnerDetails("Partner details", [
    ["Gender", "..."],
    ["Age", "..."],
    ["Country", "..."]
  ]);
}

function showPartnerDetails(data) {
  const partner = data?.partner && typeof data.partner === "object" ? data.partner : {};
  const detailsHidden = data?.detailsHidden === true;
  const partnerName = displayValue(partner.nick);
  remoteVideoName.textContent = partnerName === "-" ? "Guest" : partnerName;
  renderPartnerDetails("Partner details", [
    ["Gender", partner.gender],
    ["Age", partner.age],
    ["Country", partner.country]
  ].map(([label, value]) => [label, displayValue(value)]), detailsHidden);

  if (detailsHidden) {
    const loginLink = document.createElement("a");
    loginLink.href = "/login";
    loginLink.textContent = "Log in to view more details";
    partnerDetails.appendChild(loginLink);
  }
}

async function prepareLocalMedia() {
  if (hasRequiredMedia()) return true;
  if (mediaRequest) return mediaRequest;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("Camera and microphone access requires a supported browser and a secure connection.");
    updateStartButton();
    return false;
  }

  mediaRequest = (async () => {
    startButton.disabled = true;
    setStatus("Allow camera and microphone access to preview your video.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      const hasCamera = stream.getVideoTracks().some(track => track.readyState === "live");
      const hasMicrophone = stream.getAudioTracks().some(track => track.readyState === "live");
      if (!hasCamera || !hasMicrophone) {
        stream.getTracks().forEach(track => track.stop());
        setStatus("A working camera and microphone are required to start a video chat.");
        return false;
      }

      localStream?.getTracks().forEach(track => track.stop());
      localStream = stream;
      localVideo.srcObject = localStream;
      localStream.getTracks().forEach(track => {
        track.addEventListener("ended", () => {
          if (localStream !== stream) return;
          updateMediaButtons();
          updateStartButton();
          setStatus("Camera or microphone access ended. Turn them on again to continue.");
        });
      });
      localVideo.play().catch(() => {
        setStatus("Your camera is ready. Press play to view your video.");
      });
      updateMediaButtons();
      setStatus("Your camera preview is ready. Select New Chat to find someone.");
      return true;
    } catch (error) {
      console.error("Could not access camera and microphone:", error);
      setStatus(`Could not access the camera and microphone: ${error.message}`);
      return false;
    } finally {
      mediaRequest = null;
      startButton.disabled = false;
      updateStartButton();
    }
  })();

  return mediaRequest;
}

function signalPartner(eventName, data) {
  socket.timeout(5000).emit(eventName, data, (error, response) => {
    if (error) {
      setStatus("The video connection could not reach the server. Please try again.");
      return;
    }
    if (!response?.success) {
      setStatus(response?.message || "The video signal could not be sent.");
    }
  });
}

function getPeerConnection() {
  if (peerConnection) return peerConnection;
  if (!localStream) {
    throw new Error("Camera and microphone are not ready.");
  }

  const connection = new RTCPeerConnection(peerConfiguration);
  peerConnection = connection;
  localStream.getTracks().forEach(track => connection.addTrack(track, localStream));

  connection.onicecandidate = event => {
    if (event.candidate && isPaired) {
      signalPartner("video:candidate", event.candidate.toJSON());
    }
  };
  connection.ontrack = event => {
    remoteVideo.srcObject = event.streams[0] || new MediaStream([event.track]);
    remoteVideo.play().catch(() => {
      setStatus("The guest video is ready. Press play to start playback.");
    });
  };
  connection.onconnectionstatechange = () => {
    if (peerConnection !== connection) return;
    if (connection.connectionState === "connected") {
      clearConnectionTimeout();
      setStatus("Video call connected.");
    } else if (connection.connectionState === "failed") {
      endChat();
      setStatus("Video connection failed. Check your network and start a new chat.");
    } else if (connection.connectionState === "disconnected") {
      setStatus("Video connection interrupted.");
      scheduleConnectionFailure(
        "Video connection was lost. Check your network and start a new chat.",
        DISCONNECT_GRACE_PERIOD_MS
      );
    }
  };

  return connection;
}

async function addPendingCandidates(connection) {
  const candidates = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of candidates) {
    await connection.addIceCandidate(new RTCIceCandidate(candidate));
  }
}

async function handleOffer(offer) {
  if (!isPaired) return;
  try {
    const connection = getPeerConnection();
    await connection.setRemoteDescription(offer);
    await addPendingCandidates(connection);
    const answer = await connection.createAnswer();
    await connection.setLocalDescription(answer);
    signalPartner("video:answer", {
      type: connection.localDescription.type,
      sdp: connection.localDescription.sdp
    });
  } catch (error) {
    console.error("Could not handle video offer:", error);
    setStatus("Could not start the video call. Please leave and try again.");
  }
}

async function handleAnswer(answer) {
  if (!isPaired || !peerConnection) return;
  try {
    await peerConnection.setRemoteDescription(answer);
    await addPendingCandidates(peerConnection);
  } catch (error) {
    console.error("Could not handle video answer:", error);
    setStatus("Could not connect the video call. Please leave and try again.");
  }
}

async function handleCandidate(candidate) {
  if (!isPaired) return;
  try {
    if (!peerConnection?.remoteDescription) {
      pendingCandidates.push(candidate);
      return;
    }
    await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
  } catch (error) {
    console.error("Could not add video connection candidate:", error);
    setStatus("Could not establish the video connection. Please leave and try again.");
  }
}

startButton.addEventListener("click", async () => {
  if (isSearching || isPaired) {
    endChat();
    setStatus("You left the conversation.");
    return;
  }

  if (!hasRequiredMedia()) {
    await prepareLocalMedia();
    return;
  }

  if (!socket.connected) {
    setStatus("Not connected to the server. Please wait and try again.");
    return;
  }

  startButton.disabled = true;
  try {
    setStatus("Looking for someone to talk to...");
    const response = await new Promise((resolve, reject) => {
      socket.timeout(5000).emit("startVideo", { camera: true, microphone: true }, (error, result) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(result);
      });
    });
    if (!response?.success) {
      setStatus(response?.message || "The server could not verify camera and microphone access.");
      return;
    }

    isSearching = true;
    updateStartButton();
  } catch (error) {
    console.error("Could not start video search:", error);
    setStatus(`Could not start searching: ${error.message}`);
  } finally {
    startButton.disabled = false;
    updateStartButton();
  }
});

microphoneButton.addEventListener("click", () => {
  const tracks = localStream?.getAudioTracks() || [];
  if (!tracks.length) return;
  tracks.forEach(track => {
    track.enabled = !track.enabled;
  });
  updateMediaButtons();
});

socket.on("paired", async data => {
  if (!isPaired) playSound("join");
  isSearching = false;
  isPaired = true;
  scheduleConnectionFailure("Could not establish the video connection. Check your network and start a new chat.");
  showPartnerDetails(data);
  reportControls.setRoomId(data?.roomId, socket.id, socket.connectionId);
  updateStartButton();
  setStatus(data?.partner?.nick
    ? `Connected with ${data.partner.nick}. Starting video...`
    : "Connected with a user. Starting video...");

  if (!data?.initiator) return;
  try {
    const connection = getPeerConnection();
    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    signalPartner("video:offer", {
      type: connection.localDescription.type,
      sdp: connection.localDescription.sdp
    });
  } catch (error) {
    console.error("Could not create video offer:", error);
    setStatus("Could not start the video call. Please leave and try again.");
  }
});

socket.on("video:offer", handleOffer);
socket.on("video:answer", handleAnswer);
socket.on("video:candidate", handleCandidate);

socket.on("left", () => {
  endChat(false);
  setStatus("The other user left the conversation.");
});

socket.on("partner-unresponsive", () => {
  endChat(false);
  setStatus("The other user is not responding.");
});

socket.on("disconnect", () => {
  endChat(false);
  setStatus("Server connection lost. Reconnect and start a new chat.");
});

socket.on("connect", () => {
  if (!isSearching && !isPaired) {
    setStatus(hasRequiredMedia()
      ? "Your camera preview is ready. Select New Chat to find someone."
      : "Connected to the server. Turn on your camera to start a video chat.");
  }
});

updateMediaButtons();
updateStartButton();
prepareLocalMedia();
