export interface CommandDefinition {
  id: string;
  title: string;
  category?: string;
  shortcut?: string;
  handler: (...args: unknown[]) => void | Promise<void>;
}

class CommandRegistry {
  private commands = new Map<string, CommandDefinition>();

  register(command: CommandDefinition): () => void {
    if (this.commands.has(command.id)) {
      console.warn(`[CommandRegistry] Overwriting existing command: ${command.id}`);
    }
    this.commands.set(command.id, command);
    return () => {
      this.commands.delete(command.id);
    };
  }

  async execute(id: string, ...args: unknown[]): Promise<void> {
    const cmd = this.commands.get(id);
    if (!cmd) {
      throw new Error(`[CommandRegistry] Command not found: ${id}`);
    }
    await cmd.handler(...args);
  }

  list(): CommandDefinition[] {
    return Array.from(this.commands.values());
  }
}

export const commandRegistry = new CommandRegistry();
