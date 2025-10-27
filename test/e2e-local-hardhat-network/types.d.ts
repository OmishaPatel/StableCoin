// Type declarations for E2E tests
declare module 'pg' {
  export interface QueryResult<R = any> {
    rows: R[];
    rowCount: number;
    command: string;
  }

  export class Pool {
    constructor(config?: any);
    query(text: string, params?: any[]): Promise<QueryResult>;
    end(): Promise<void>;
  }
}