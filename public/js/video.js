import { initSocket } from "/js/socket.js";
import { initReportControls } from "/js/report.js";

const socket = initSocket();
const reportControls = initReportControls();
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const statusMessage = document.getElementById("videoStatus");
const startButton = document.getElementById("StartButton");
const microphoneButton = document.getElementById("MicrophoneButton");
const microphoneMutedIndicator = document.getElementById("microphoneMutedIndicator");
const notificationSoundButton = document.getElementById("NotificationSoundButton");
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
let areNotificationSoundsEnabled = getSoundStatus();

const microphoneOnIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" height="24px" width="24px" fill="#e3e3e3" aria-hidden="true"><path d="M9.88,13.13Q9,12.25 9,11V5Q9,3.75 9.88,2.88T12,2t2.13,0.88T15,5v6q0,1.25-0.88,2.13T12,14T9.88,13.13ZM12,8ZM11,21V17.93Q8.4,17.58 6.7,15.6T5,11H7q0,2.07 1.46,3.54T12,16t3.54-1.46T17,11h2q0,2.63-1.7,4.6T13,17.93V21H11Zm1.71-9.29Q13,11.43 13,11V5q0-0.43-0.29-0.71T12,4T11.29,4.29T11,5v6q0,0.42 0.29,0.71T12,12t0.71-0.29Z"/></svg>';
const microphoneOffIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" height="24px" width="24px" fill="#e3e3e3" aria-hidden="true"><path d="M17.75,14.95L16.3,13.5q0.35-0.58 0.52-1.2T17,11h2q0,1.1-0.32,2.09q-0.32,0.99-0.93,1.86ZM12,9.15Zm2.8,2.8L13,10.15V5q0-0.43-0.29-0.71T12,4T11.29,4.29T11,5V8.15l-2-2V5Q9,3.75 9.88,2.88T12,2t2.13,0.88T15,5v6q0,0.27-0.06,0.5T14.8,11.95ZM11,21V17.93Q8.4,17.58 6.7,15.6T5,11H7q0,2.07 1.44,3.54T12,16q0.85,0 1.61-0.26Q14.38,15.48 15,15l1.43,1.43Q15.7,17 14.84,17.4T13,17.93V21H11Zm8.8,1.6L1.4,4.2L2.8,2.8L21.2,21.2l-1.4,1.4Z"/></svg>';
const audioOnIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" height="24px" width="24px" fill="#e3e3e3" aria-hidden="true"><path d="M14,20.73V18.68q2.25-0.65 3.63-2.5T19,11.98t-1.38-4.2Q16.25,5.93 14,5.27V3.22q3.1,0.7 5.05,3.14T21,11.98t-1.95,5.61T14,20.73ZM3,15V9H7l5-5V20L7,15H3Zm11,1V7.95Q15.18,8.5 15.84,9.6T16.5,12q0,1.27-0.66,2.36T14,16ZM10,8.85L7.85,11H5v2H7.85L10,15.15V8.85ZM7.5,12Z"/></svg>';
const audioOffIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" height="24px" width="24px" fill="#e3e3e3" aria-hidden="true"><path d="M19.8,22.6l-3.02-3.03q-0.63,0.4-1.33,0.69T14,20.73V18.68q0.35-0.13 0.69-0.25q0.34-0.13 0.64-0.3L12,14.8V20L7,15H3V9H6.2L1.4,4.2L2.8,2.8L21.2,21.2l-1.4,1.4Zm-0.2-5.8l-1.45-1.45q0.42-0.78 0.64-1.63T19,11.98q0-2.35-1.38-4.2Q16.25,5.93 14,5.27V3.22q3.1,0.7 5.05,3.14T21,11.98q0,1.32-0.36,2.55T19.6,16.8Zm-3.35-3.35L14,11.2V7.95Q15.18,8.5 15.84,9.6T16.5,12q0,0.38-0.06,0.74t-0.19,0.71ZM12,9.2L9.4,6.6L12,4V9.2Zm-2,5.95V12.8L8.2,11H5v2H7.85L10,15.15ZM9.1,11.9Z"/></svg>';
let connectionTimeout = null;

function setStatus(message) {
  statusMessage.textContent = message;
}

function updateMediaButtons() {
  const audioTracks = localStream?.getAudioTracks() || [];
  const hasAudio = audioTracks.some(track => track.readyState === "live");
  const microphoneMuted = hasAudio && !audioTracks.some(track => track.enabled && track.readyState === "live");
  microphoneButton.disabled = !hasAudio;
  microphoneButton.innerHTML = microphoneMuted ? microphoneOffIcon : microphoneOnIcon;
  microphoneButton.setAttribute("aria-label", microphoneMuted ? "Unmute microphone" : "Mute microphone");
  microphoneButton.title = microphoneMuted ? "Unmute microphone" : "Mute microphone";
  microphoneButton.setAttribute("aria-pressed", String(microphoneMuted));
  microphoneMutedIndicator.innerHTML = microphoneOffIcon;
  microphoneMutedIndicator.hidden = !microphoneMuted;
}

function updateNotificationSoundButton() {
  notificationSoundButton.innerHTML = areNotificationSoundsEnabled ? audioOnIcon : audioOffIcon;
  notificationSoundButton.setAttribute("aria-label", areNotificationSoundsEnabled
    ? "Mute notification sounds"
    : "Enable notification sounds");
  notificationSoundButton.title = areNotificationSoundsEnabled
    ? "Mute notification sounds"
    : "Enable notification sounds";
  notificationSoundButton.setAttribute("aria-pressed", String(!areNotificationSoundsEnabled));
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

notificationSoundButton.addEventListener("click", () => {
  areNotificationSoundsEnabled = !areNotificationSoundsEnabled;
  mute(areNotificationSoundsEnabled);
  setSoundStatus(areNotificationSoundsEnabled);
  updateNotificationSoundButton();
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
updateNotificationSoundButton();
updateStartButton();
prepareLocalMedia();
