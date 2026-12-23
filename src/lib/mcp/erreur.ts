/** Erreur d'outil MCP au message lisible, rendue telle quelle à l'IA (isError), jamais un détail technique. */
export class ErreurOutil extends Error {
  /** Statut HTTP rendu par /api/atlas : 400 (à corriger par l'appelant) sauf mention contraire. */
  readonly status: number = 400;
}

export const MESSAGE_INDISPONIBLE = "Données du marché momentanément indisponibles : réessayez dans quelques minutes.";

/** Source du marché (ClickHouse d'ODH) injoignable ou en défaut : une panne passagère, pas un filtre à corriger (503). */
export class SourceIndisponible extends ErreurOutil {
  override readonly status = 503;
  constructor(readonly cause_technique: string) {
    super(MESSAGE_INDISPONIBLE);
  }
}
