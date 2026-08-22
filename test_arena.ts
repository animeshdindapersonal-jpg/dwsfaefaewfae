import { ProceduralArenaGenerator } from './src/engine/ProceduralArena';
const gen = new ProceduralArenaGenerator();
console.log("Generating...");
const arena = gen.generateArena(12345, 'TITAN_YARD');
console.log("Arena generated!", arena.bounds);
