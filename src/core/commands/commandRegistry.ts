export interface CommandDefinition {
  id: string;
  title: string;
  category?: string;
  shortcut?: string;
  handler: (...args: unknown[]) => unknown;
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

  async execute<T = void>(id: string, ...args: unknown[]): Promise<T> {
    const cmd = this.commands.get(id);
    if (!cmd) {
      throw new Error(`[CommandRegistry] Command not found: ${id}`);
    }
    return (await cmd.handler(...args)) as T;
  }

  list(): CommandDefinition[] {
    return Array.from(this.commands.values());
  }
}

export const commandRegistry = new CommandRegistry();
