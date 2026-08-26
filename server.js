const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const rooms = {};

const ROLE_DESCRIPTIONS = {
  '마피아': {
    ko: '밤마다 한 명을 선택하여 살해할 수 있습니다. 정체를 숨기고 시민들을 설득하세요.',
    ru: 'Каждый ход вы можете выбрать и убить одного игрока. Скрывайте свою личность и убеждайте горожан.'
  },
  '경찰': {
    ko: '밤마다 한 명을 조사하여 그 사람이 마피아인지 확인할 수 있습니다.',
    ru: 'Каждую ночь вы можете проверить одного игрока и узнать, является ли он мафией.'
  },
  '의사': {
    ko: '밤마다 한 명을 선택하여 마피아의 공격으로부터 살릴 수 있습니다.',
    ru: 'Каждую ночь вы можете спасти одного игрока от атаки мафии. Можно выбрать и себя.'
  },
  '매춘부': {
    ko: '밤마다 한 명을 선택하여 그 사람의 능력을 그날 밤 동안 무력화합니다.',
    ru: 'Каждую ночь вы можете выбрать одного игрока и заблокировать его способность на эту ночь.'
  },
  '시민': {
    ko: '별도의 밤 능력은 없습니다. 밤 동안 [확인] 버튼을 눌러주세요.',
    ru: 'У вас нет ночных способностей. Нажмите кнопку [Подтвердить] ночью.'
  }
};

function assignRoles(players, options = { mafiaCount: 1, useProstitute: false }) {
  const count = players.length;
  const roles = [];
  
  const mCount = parseInt(options.mafiaCount) || 1;
  for (let i = 0; i < mCount; i++) roles.push('마피아');
  
  roles.push('경찰');
  roles.push('의사');

  if (options.useProstitute && count >= roles.length + 1) {
    roles.push('매춘부');
  }

  while (roles.length < count) roles.push('시민');

  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }

  players.forEach((player, index) => {
    player.role = roles[index];
    player.isAlive = true;
  });
}

function getPublicPlayers(players) {
  return players.map(p => ({
    id: p.id,
    username: p.username,
    isAlive: p.isAlive,
    isMafia: p.isAlive ? null : (p.role === '마피아')
  }));
}

function checkGameEnd(roomId) {
  const room = rooms[roomId];
  if (!room) return false;

  const alivePlayers = room.players.filter(p => p.isAlive);
  const aliveMafia = alivePlayers.filter(p => p.role === '마피아');
  const aliveCitizen = alivePlayers.filter(p => p.role !== '마피아');

  if (aliveMafia.length === 0) {
    if (room.timer) clearInterval(room.timer);
    io.to(roomId).emit('gameEnded', {
      winner: '시민',
      msg: '🎉 모든 마피아가 제압되었습니다. 시민이 승리했습니다! / Победили горожане!'
    });
    room.state = 'ENDED';
    return true;
  }

  if (aliveMafia.length >= aliveCitizen.length) {
    if (room.timer) clearInterval(room.timer);
    io.to(roomId).emit('gameEnded', {
      winner: '마피아',
      msg: '🔪 마피아 수가 시민 수 이상입니다. 마피아가 승리했습니다! / Победила мафия!'
    });
    room.state = 'ENDED';
    return true;
  }

  return false;
}

io.on('connection', (socket) => {
  socket.on('joinRoom', ({ roomId, username }) => {
    socket.join(roomId);
    socket.roomId = roomId;
    socket.username = username;

    if (!rooms[roomId]) {
      rooms[roomId] = {
        players: [],
        state: 'LOBBY',
        nightActions: {},
        nightDoneUsers: new Set(),
        votes: {},
        timer: null
      };
    }

    const room = rooms[roomId];
    
    let existingPlayer = room.players.find(p => p.username === username);
    if (existingPlayer) {
      existingPlayer.id = socket.id;
    } else {
      room.players.push({ id: socket.id, username, role: null, isAlive: true });
    }

    io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));
  });

  socket.on('reconnectUser', ({ roomId, username }) => {
    const room = rooms[roomId];
    if (!room) return;

    socket.join(roomId);
    socket.roomId = roomId;
    socket.username = username;

    const me = room.players.find(p => p.username === username);
    if (me) {
      me.id = socket.id;

      socket.emit('reconnectSuccess', {
        state: room.state,
        role: me.role,
        descKo: me.role ? ROLE_DESCRIPTIONS[me.role].ko : '',
        descRu: me.role ? ROLE_DESCRIPTIONS[me.role].ru : '',
        players: getPublicPlayers(room.players)
      });
      io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));
    }
  });

  const handleStartGame = (socket, options) => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room) return;

    if (room.players.length < 5 || room.players.length > 10) {
      socket.emit('systemMessage', `현재 인원: ${room.players.length}명. 5명~10명만 진행 가능합니다.`);
      return;
    }

    if (room.timer) clearInterval(room.timer);

    assignRoles(room.players, options);
    io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));

    room.players.forEach((p) => {
      io.to(p.id).emit('gameStarted', {
        role: p.role,
        descKo: ROLE_DESCRIPTIONS[p.role].ko,
        descRu: ROLE_DESCRIPTIONS[p.role].ru
      });
    });

    startNightPhase(roomId);
  };

  socket.on('startGame', (options) => handleStartGame(socket, options));
  socket.on('restartGame', (options) => handleStartGame(socket, options));

  socket.on('skipDayPhase', () => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (room && room.state === 'DAY') {
      if (room.timer) clearInterval(room.timer);
      startVotePhase(roomId);
    }
  });

  socket.on('nightAction', ({ targetId }) => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'NIGHT') return;

    const me = room.players.find((p) => p.id === socket.id);
    if (!me || !me.isAlive) return;

    if (room.nightDoneUsers.has(socket.id)) return;
    room.nightDoneUsers.add(socket.id);

    if (me.role === '마피아' && targetId) room.nightActions.mafiaTarget = targetId;
    if (me.role === '의사' && targetId) room.nightActions.doctorTarget = targetId;
    if (me.role === '경찰' && targetId) room.nightActions.policeTarget = targetId;
    if (me.role === '매춘부' && targetId) room.nightActions.prostituteTarget = targetId;

    const alivePlayers = room.players.filter(p => p.isAlive);
    if (room.nightDoneUsers.size >= alivePlayers.length) {
      startDayPhase(roomId);
    }
  });

  socket.on('voteAction', ({ targetId }) => {
    const roomId = socket.roomId;
    const room = rooms[roomId];
    if (!room || room.state !== 'VOTE') return;

    const me = room.players.find((p) => p.id === socket.id);
    if (!me || !me.isAlive) return;

    room.votes[socket.id] = targetId;

    const alivePlayers = room.players.filter(p => p.isAlive);
    if (Object.keys(room.votes).length >= alivePlayers.length) {
      processVoteResult(roomId);
    }
  });

  socket.on('disconnect', () => {
    const roomId = socket.roomId;
    if (!roomId || !rooms[roomId]) return;

    const room = rooms[roomId];
    room.players = room.players.filter(p => p.id !== socket.id);

    if (room.players.length === 0) {
      if (room.timer) clearInterval(room.timer);
      delete rooms[roomId];
    } else {
      io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));
    }
  });
});

function startNightPhase(roomId) {
  const room = rooms[roomId];
  if (checkGameEnd(roomId)) return;

  room.state = 'NIGHT';
  room.nightActions = {};
  room.nightDoneUsers = new Set();

  if (room.timer) clearInterval(room.timer);

  io.to(roomId).emit('phaseChange', {
    phase: 'NIGHT',
    msg: '🌙 밤이 되었습니다. 모두 자신의 행동 또는 [확인] 버튼을 눌러주세요.'
  });
}

function startDayPhase(roomId) {
  const room = rooms[roomId];
  if (room.timer) clearInterval(room.timer);

  const { mafiaTarget, doctorTarget, policeTarget, prostituteTarget } = room.nightActions;

  let effectiveMafiaTarget = mafiaTarget;
  let effectiveDoctorTarget = doctorTarget;
  let effectivePoliceTarget = policeTarget;

  if (prostituteTarget) {
    const blockedPlayer = room.players.find(p => p.id === prostituteTarget);
    if (blockedPlayer) {
      if (blockedPlayer.role === '마피아') effectiveMafiaTarget = null;
      if (blockedPlayer.role === '의사') effectiveDoctorTarget = null;
      if (blockedPlayer.role === '경찰') effectivePoliceTarget = null;
    }
  }

  const policePlayer = room.players.find(p => p.role === '경찰' && p.isAlive);
  if (policePlayer && policeTarget) {
    if (effectivePoliceTarget === null) {
      io.to(policePlayer.id).emit('policeResult', {
        targetName: '',
        isMafia: '매춘부에 의해 유혹당하여 그날 밤 조사를 진행하지 못했습니다.'
      });
    } else {
      const target = room.players.find(p => p.id === policeTarget);
      if (target) {
        const isMafia = target.role === '마피아';
        io.to(policePlayer.id).emit('policeResult', {
          targetName: target.username,
          isMafia: isMafia ? '마피아입니다!' : '마피아가 아닙니다.'
        });
      }
    }
  }

  let deadPlayer = null;
  if (effectiveMafiaTarget && effectiveMafiaTarget !== effectiveDoctorTarget) {
    const victim = room.players.find((p) => p.id === effectiveMafiaTarget);
    if (victim) {
      victim.isAlive = false;
      deadPlayer = victim.username;
    }
  }

  room.state = 'DAY';
  io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));

  const nightResultMsg = deadPlayer
    ? `지난밤 마피아의 공격으로 [${deadPlayer}]님이 사망하셨습니다.`
    : '의사의 응급 처치 또는 누군가의 방해로 지난밤 아무도 죽지 않았습니다!';

  io.to(roomId).emit('phaseChange', {
    phase: 'DAY',
    msg: `☀️ 아침이 되었습니다. ${nightResultMsg}`
  });

  if (checkGameEnd(roomId)) return;

  let timeLeft = 150;
  room.timer = setInterval(() => {
    io.to(roomId).emit('timerUpdate', { timeLeft });
    timeLeft--;

    if (timeLeft < 0) {
      clearInterval(room.timer);
      startVotePhase(roomId);
    }
  }, 1000);
}

function startVotePhase(roomId) {
  const room = rooms[roomId];
  if (room.state === 'ENDED') return;

  room.state = 'VOTE';
  room.votes = {};

  io.to(roomId).emit('phaseChange', {
    phase: 'VOTE',
    msg: '⚖️ 토론 시간이 끝났습니다. 마피아로 의심되는 플레이어에게 투표하세요!'
  });
}

function processVoteResult(roomId) {
  const room = rooms[roomId];
  const voteCounts = {};

  Object.values(room.votes).forEach(targetId => {
    if (targetId) {
      voteCounts[targetId] = (voteCounts[targetId] || 0) + 1;
    }
  });

  let maxVotes = 0;
  let executedTargetId = null;
  let isTie = false;

  for (const [targetId, count] of Object.entries(voteCounts)) {
    if (count > maxVotes) {
      maxVotes = count;
      executedTargetId = targetId;
      isTie = false;
    } else if (count === maxVotes) {
      isTie = true;
    }
  }

  let voteMsg = '';
  if (isTie || !executedTargetId) {
    voteMsg = '투표 결과: 동점 또는 무투표로 아무도 처형되지 않았습니다.';
  } else {
    const executedPlayer = room.players.find(p => p.id === executedTargetId);
    if (executedPlayer) {
      executedPlayer.isAlive = false;
      const isMafia = executedPlayer.role === '마피아';
      const roleText = isMafia ? '마피아였습니다.' : '마피아가 아니었습니다.';
      voteMsg = `투표 결과: [${executedPlayer.username}]님이 주민들의 투표로 처형되었습니다. (${roleText})`;
    }
  }

  io.to(roomId).emit('updatePlayers', getPublicPlayers(room.players));
  io.to(roomId).emit('systemMessage', voteMsg);

  if (!checkGameEnd(roomId)) {
    setTimeout(() => {
      startNightPhase(roomId);
    }, 3000);
  }
}

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => console.log(`서버가 포트 ${PORT}에서 실행 중입니다.`));
