import { useEffect, useRef, useState } from "react";
import { socket } from "../main";
import CryptoJS from "crypto-js";

const config = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

export default function Room() {
  const localVideo = useRef();
  const remoteVideo = useRef();
  const canvasRef = useRef(null);
  const drawing = useRef(false);

  const pcRef = useRef(null);
  const dataChannelRef = useRef(null);

  const [roomId] = useState("test123");

  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState("");

  // ================= CAMERA =================

  const startCamera = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });

    localVideo.current.srcObject = stream;
    window.localStream = stream;
  };

  // ================= PEER =================

  const createPeer = (targetId) => {
    const pc = new RTCPeerConnection(config);

    window.localStream.getTracks().forEach(track => {
      pc.addTrack(track, window.localStream);
    });

    // data channel create (caller)
    if (!dataChannelRef.current) {
      const dc = pc.createDataChannel("file");
      dataChannelRef.current = dc;

      dc.onmessage = handleFileReceive;
    }

    // data channel receive (receiver)
    pc.ondatachannel = (e) => {
      dataChannelRef.current = e.channel;
      e.channel.onmessage = handleFileReceive;
    };

    pc.ontrack = (e) => {
      remoteVideo.current.srcObject = e.streams[0];
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit("ice-candidate", {
          to: targetId,
          candidate: e.candidate,
        });
      }
    };

    pcRef.current = pc;
    return pc;
  };

  const handleFileReceive = (e) => {
    const blob = new Blob([e.data]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "received_file";
    a.click();
  };

  // ================= SCREEN SHARE =================

  const shareScreen = async () => {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
    });

    const screenTrack = screenStream.getVideoTracks()[0];

    const sender = pcRef.current
      .getSenders()
      .find(s => s.track.kind === "video");

    sender.replaceTrack(screenTrack);
    localVideo.current.srcObject = screenStream;

    screenTrack.onended = () => {
      const camTrack = window.localStream.getVideoTracks()[0];
      sender.replaceTrack(camTrack);
      localVideo.current.srcObject = window.localStream;
    };
  };

  // ================= FILE SEND =================

  const sendFile = (file) => {
    if (!dataChannelRef.current) {
      alert("Peer not connected yet");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      dataChannelRef.current.send(reader.result);
      alert("File sent");
    };

    reader.readAsArrayBuffer(file);
  };

  // ================= CHAT ENCRYPT =================

  const sendMessage = () => {
    if (!message) return;

    const encrypted = CryptoJS.AES.encrypt(message, roomId).toString();

    socket.emit("chat-message", {
      roomId,
      message: encrypted,
    });

    setMessage("");
  };

  // ================= WHITEBOARD =================

  const startDraw = (e) => {
    drawing.current = true;
    draw(e);
  };

  const endDraw = () => {
    drawing.current = false;
    const ctx = canvasRef.current.getContext("2d");
    ctx.beginPath();
  };

  const draw = (e) => {
    if (!drawing.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const ctx = canvasRef.current.getContext("2d");
    ctx.lineWidth = 2;
    ctx.lineCap = "round";

    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y);

    socket.emit("draw", { roomId, data: { x, y } });
  };

  const clearBoard = () => {
    const ctx = canvasRef.current.getContext("2d");
    ctx.clearRect(0, 0, 600, 300);
    socket.emit("clear-board", roomId);
  };

  // ================= ROOM =================

  const joinRoom = () => {
    socket.emit("join-room", { roomId, user: "user" });
  };

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    alert("Link copied");
  };

  // ================= SOCKET =================

  useEffect(() => {
    startCamera();

    socket.on("user-joined", async (id) => {
      const pc = createPeer(id);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("offer", { to: id, offer });
    });

    socket.on("offer", async ({ from, offer }) => {
      const pc = createPeer(from);
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit("answer", { to: from, answer });
    });

    socket.on("answer", async ({ answer }) => {
      await pcRef.current.setRemoteDescription(answer);
    });

    socket.on("ice-candidate", async ({ candidate }) => {
      if (pcRef.current) {
        await pcRef.current.addIceCandidate(candidate);
      }
    });

    socket.on("draw", ({ x, y }) => {
      const ctx = canvasRef.current.getContext("2d");
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y);
    });

    socket.on("clear-board", () => {
      const ctx = canvasRef.current.getContext("2d");
      ctx.clearRect(0, 0, 600, 300);
    });

    socket.on("chat-message", (data) => {
      const bytes = CryptoJS.AES.decrypt(data.message, roomId);
      const text = bytes.toString(CryptoJS.enc.Utf8);
      setMessages(prev => [...prev, text]);
    });

    return () => {
      socket.off("user-joined");
      socket.off("offer");
      socket.off("answer");
      socket.off("ice-candidate");
      socket.off("draw");
      socket.off("clear-board");
      socket.off("chat-message");
    };
  }, []);

  // ================= UI =================

  return (
    <div>
      <h2>Video Call Room</h2>

      <button onClick={joinRoom}>Join Room</button>
      <button onClick={shareScreen}>Share Screen</button>
      <button onClick={copyLink}>Copy Room Link</button>
      <button onClick={() => window.location.href = "/"}>Leave Room</button>

      <input type="file" onChange={(e) => sendFile(e.target.files[0])} />

      <div style={{ display: "flex", gap: 20 }}>
        <video ref={localVideo} autoPlay muted width="300" />
        <video ref={remoteVideo} autoPlay width="300" />
      </div>

      <canvas
        ref={canvasRef}
        width={600}
        height={300}
        style={{ border: "1px solid black" }}
        onMouseDown={startDraw}
        onMouseUp={endDraw}
        onMouseMove={draw}
      />

      <button onClick={clearBoard}>Clear Board</button>

      <div>
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Type message"
        />
        <button onClick={sendMessage}>Send</button>

        {messages.map((m, i) => (
          <div key={i}>{m}</div>
        ))}
      </div>
    </div>
  );
}
