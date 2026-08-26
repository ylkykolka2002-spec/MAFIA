const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const rooms = {};

io.on('connection', (socket) => {
  // 방 입장
  socket.on('joinRoom', ({ roomId, nickname }) => {
    if (!rooms[roomId]) {
      rooms[roomId] = { players: [], currentPhase: 'WAITING' };
    }
    const room = rooms[roomId];
    
    // 플레이어 추가
    const existingPlayer = room.players.find(p => p.nickname === nickname);
    if (!existingPlayer) {
      room.players.push({ socketId: socket.id, nickname, role: '', isAlive: true });
    } else {
      existingPlayer.socketId = socket.id;
    }

    socket.join(roomId);
    socket.emit('joinSuccess', { roomId, nickname });
  });

  // 새로고침 유저 재연결
  socket.on('reconnectUser', ({ roomId, nickname }) => {
    const room = rooms[roomId];
    if (!room) return;

    const player = room.players.find(p => p.nickname === nickname);
    if (player) {
      player.socketId = socket.id;
      socket.join(roomId);

      socket.emit('reconnectSuccess', {
        roomId,
        role: player.role,
        currentPhase: room.currentPhase
      });
    }
  });

  // 경찰 조사 이벤트 예시
  socket.on('investigate', ({ roomId, targetNickname }) => {
    const room = rooms[roomId];
    if (!room) return;

    const target = room.players.find(p => p.nickname === targetNickname);
    if (target) {
      const isMafia = target.role === '마피아';
      socket.emit('policeResult', { targetName: targetNickname, isMafia });
    }
  });
});

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => {
  console.log(`서버가 포트 ${PORT}에서 실행 중입니다.`);
});