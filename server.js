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
      rooms[roomId] = {
        players: [],
        status: 'WAITING',
        host: socket.id,
        timer: null
      };
    }
    const room = rooms[roomId];

    // 기존 플레이어 세션 확인
    let player = room.players.find(p => p.nickname === nickname);
    if (!player) {
      player = { socketId: socket.id, nickname, role: '', isAlive: true };
      room.players.push(player);
    } else {
      player.socketId = socket.id; // 새로고침 시 소켓 갱신
    }

    socket.join(roomId);
    socket.emit('joinSuccess', {
      roomId,
      nickname,
      isHost: room.host === socket.id || room.players[0].socketId === socket.id,
      status: room.status
    });

    io.to(roomId).emit('updatePlayerList', room.players);
  });

  // 새로고침 복구 요청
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
        status: room.status,
        players: room.players
      });
      io.to(roomId).emit('updatePlayerList', room.players);
    }
  });

  // 게임 시작 (방장전용)
  socket.on('startGame', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;

    const count = room.players.length;
    if (count < 3) {
      return socket.emit('systemMessage', '최소 3명 이상의 플레이어가 필요합니다.');
    }

    room.status = 'PLAYING';
    
    // 역할 무작위 배분 (마피아 1명, 경찰 1명, 나머지 시민)
    const roles = ['마피아', '경찰'];
    while (roles.length < count) roles.push('시민');
    roles.sort(() => Math.random() - 0.5);

    room.players.forEach((p, idx) => {
      p.role = roles[idx];
      p.isAlive = true;
      io.to(p.socketId).emit('assignRole', p.role);
    });

    io.to(roomId).emit('gameStarted', {
      message: '게임이 시작되었습니다! 낮 토론을 진행하세요.',
      players: room.players
    });
  });

  // 경찰 조사 기능
  socket.on('investigate', ({ roomId, targetNickname }) => {
    const room = rooms[roomId];
    if (!room) return;

    const target = room.players.find(p => p.nickname === targetNickname);
    if (target) {
      const isMafia = target.role === '마피아';
      socket.emit('policeResult', { targetName: targetNickname, isMafia });
    }
  });

  // 연결 해제
  socket.on('disconnect', () => {
    // 연결 해제시 별도 처리 생략 (재접속 지원)
  });
});

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => {
  console.log(`서버가 포트 ${PORT}에서 실행 중입니다.`);
});
