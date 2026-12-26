import {
  AGENT_BEE_HEIGHT,
  AGENT_BEE_WIDTH,
  MIELLA_SIZE,
  agentBeeLayers,
  miellaLayers,
  type AgentBeeColor,
  type MiellaMood,
  type SpriteLayer,
} from "@/lib/mascot/miella-art";

function PixelArt({ layers, width, height, className }: {
  layers: SpriteLayer[];
  width: number;
  height: number;
  className: string;
}) {
  return (
    <svg viewBox={`0 0 ${width} ${height}`} shapeRendering="crispEdges" aria-hidden="true" className={className}>
      {layers.map(({ color, d }) => (
        <path key={color} fill={color} d={d} />
      ))}
    </svg>
  );
}

/** Decorative: the text next to her always says the same thing. */
export function Miella({ mood, className = "h-12 w-12 shrink-0" }: { mood: MiellaMood; className?: string }) {
  return <PixelArt layers={miellaLayers(mood)} width={MIELLA_SIZE} height={MIELLA_SIZE} className={className} />;
}

/** The small bee of an agent. Decorative: the name of the agent stands next to it. */
export function AgentBee({ color }: { color: AgentBeeColor }) {
  return (
    <PixelArt
      layers={agentBeeLayers(color)}
      width={AGENT_BEE_WIDTH}
      height={AGENT_BEE_HEIGHT}
      className="h-[12.5px] w-5 shrink-0"
    />
  );
}
