import { Puzzle, Sparkles, Terminal, Zap } from "lucide-react";
import type { CommandItem, CommandTrigger } from "./composer-commands";

export function CommandPalette({
  trigger,
  items,
  activeIndex,
  onHover,
  onSelect,
}: {
  trigger: CommandTrigger;
  items: CommandItem[];
  activeIndex: number;
  onHover: (index: number) => void;
  onSelect: (item: CommandItem) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="command-palette" role="listbox" aria-label={trigger === "/" ? "斜杠指令" : "提及指令"}>
        <div className="command-palette-empty">
          {trigger === "/" ? "没有匹配的斜杠指令" : "没有匹配的 @ 提及"}
        </div>
      </div>
    );
  }

  return (
    <div className="command-palette" role="listbox" aria-label={trigger === "/" ? "斜杠指令" : "提及指令"}>
      <div className="command-palette-hint">
        {trigger === "/" ? "输入 / 触发会话任务、权限模式与 Skills" : "输入 @ 提及 Skills 或 MCP"}
      </div>
      <div className="command-palette-list">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            className={`command-palette-item${index === activeIndex ? " is-active" : ""}`}
            onMouseEnter={() => onHover(index)}
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(item);
            }}
          >
            <span className={`command-palette-icon kind-${item.kind}`}>
              {itemIcon(item)}
            </span>
            <span className="command-palette-copy">
              <span className="command-palette-label">{item.label}</span>
              <span className="command-palette-description">{item.description}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function itemIcon(item: CommandItem) {
  if (item.action === "mode") return <Terminal size={15} />;
  if (item.id.startsWith("mcp:")) return <Puzzle size={15} />;
  if (item.kind === "mention") return <Sparkles size={15} />;
  if (item.id.startsWith("skill-")) return <Zap size={15} />;
  return <Sparkles size={15} />;
}
