export interface TableColumn<T> {
  header: string;
  value: (row: T) => string;
  align?: "left" | "right";
}

function pad(value: string, width: number, align: "left" | "right"): string {
  return align === "right" ? value.padStart(width, " ") : value.padEnd(width, " ");
}

export function renderTable<T>(rows: T[], columns: TableColumn<T>[]): string {
  const widths = columns.map((column) => {
    const cellWidths = rows.map((row) => column.value(row).length);
    return Math.max(column.header.length, ...cellWidths, 0);
  });

  const header = columns
    .map((column, index) => pad(column.header, widths[index]!, column.align ?? "left"))
    .join(" | ");

  const separator = widths.map((width) => "-".repeat(width)).join("-+-");

  const body = rows.map((row) =>
    columns
      .map((column, index) => pad(column.value(row), widths[index]!, column.align ?? "left"))
      .join(" | ")
  );

  return [header, separator, ...body].join("\n");
}

