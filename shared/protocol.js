shared/protocol.js
'use strict';

const RULES = Object.freeze({
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 4,
  BUDGET: 100,
  PLAN_MS: 25_000,
  RECONNECT_MS: 30_000,
  TURNS: 12,
  RADAR: 2,
  SCAN_RADIUS: 3,
  SCANS: 2,
  TANK_RANGE: 2,
  ARTILLERY_RANGE: 4,
  COST: Object.freeze({ tank: 20, artillery: 25, fake: 3, trap: 8 })
});

const DEFAULT_LOADOUT = Object.freeze({
  tank: 2, artillery: 1, fake: 2, trap: 1
});

/**
 * Client -> server (each accepts an optional acknowledgement callback)
 *
 * room:create  {name}
 * room:join    {code,name}
 * room:resume  {code,playerId,token}
 * lobby:loadout {tank,artillery,fake,trap}  // nonnegative integer counts
 * lobby:start  {}
 * turn:plan    {turn,orders:Order[],scan?:Cell|null}
 *
 * Cell = {x:number,y:number}                 // axial coordinates on hex maps
 * Order = {unitId,action:"move"|"fire",x,y}
 *       | {unitId,action:"deploy",kind:"fake"|"trap",x,y}
 *
 * Ack = {ok:false,error:string}
 *     | {ok:true,code?,playerId?,token?}
 *
 * Server -> one authenticated socket:
 *
 * state = {code,phase,hostId,selfId,players,canStart,loadout} in lobby
 *       | {code,phase,hostId,selfId,players,turn,deadline,map,own,
 *          contacts,revealedHQs,events,winners} during/after play
 *
 * players[] = {id,name,connected,idle,score}
 * map = {grid:"square"|"hex",radius,zones:[{x,y,value}]}
 * own = {credits,scans,hq,units,plan,scanCenter}
 * own.units[] = {id,x,y,kind,hp}
 * contacts[] = {id,owner,x,y}               // NO private unit fields
 * revealedHQs[] = {owner,x,y}
 * events[] = {type:"explosion"|"hit",x,y} | {type:"hqReveal",owner,x,y}
 * deadline = Unix epoch milliseconds, or null after game over
 * winners = player ID array; empty until game over
 */
module.exports = { RULES, DEFAULT_LOADOUT };
