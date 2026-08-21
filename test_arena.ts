import { ProceduralArenaGenerator } from './src/engine/ProceduralArena';
const gen = new ProceduralArenaGenerator();
console.log("Generating...");
const arena = gen.generateArena(12345, 'BRUTALIST');
console.log("Arena generated!", arena.bounds);
