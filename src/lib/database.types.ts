export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: { Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json }; Returns: Json };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      appointments: {
        Row: {
          case_id: string | null;
          client_id: string | null;
          codice_esterno: string | null;
          created_at: string;
          created_by: string | null;
          fine: string;
          id: string;
          inizio: string;
          luogo: string;
          nominativo: string | null;
          note: string | null;
          office_id: string;
          operatore_id: string | null;
          stato: Database["public"]["Enums"]["stato_appuntamento"];
          telefono: string | null;
          tipo: string;
          titolo: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          case_id?: string | null;
          client_id?: string | null;
          codice_esterno?: string | null;
          created_at?: string;
          created_by?: string | null;
          fine: string;
          id?: string;
          inizio: string;
          luogo?: string;
          nominativo?: string | null;
          note?: string | null;
          office_id?: string;
          operatore_id?: string | null;
          stato?: Database["public"]["Enums"]["stato_appuntamento"];
          telefono?: string | null;
          tipo?: string;
          titolo: string;
          updated_at?: string;
        };
        Update: {
          case_id?: string | null;
          client_id?: string | null;
          codice_esterno?: string | null;
          created_at?: string;
          created_by?: string | null;
          fine?: string;
          id?: string;
          inizio?: string;
          luogo?: string;
          nominativo?: string | null;
          note?: string | null;
          office_id?: string;
          operatore_id?: string | null;
          stato?: Database["public"]["Enums"]["stato_appuntamento"];
          telefono?: string | null;
          tipo?: string;
          titolo?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointments_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "appointments_operatore_id_fkey";
            columns: ["operatore_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_log: {
        Row: {
          azione: string;
          created_at: string;
          dettagli: Json | null;
          entita: string | null;
          entita_id: string | null;
          id: number;
          office_id: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          azione: string;
          created_at?: string;
          dettagli?: Json | null;
          entita?: string | null;
          entita_id?: string | null;
          id?: number;
          office_id?: string | null;
          user_id?: string | null;
        };
        Update: {
          azione?: string;
          created_at?: string;
          dettagli?: Json | null;
          entita?: string | null;
          entita_id?: string | null;
          id?: number;
          office_id?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_log_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      case_checklist: {
        Row: {
          case_id: string;
          created_at: string;
          document_id: string | null;
          fatto: boolean;
          fatto_at: string | null;
          fatto_da: string | null;
          id: string;
          nota: string | null;
          office_id: string;
          ordine: number;
          voce: string;
        };
        ComputedFields: never;
        Insert: {
          case_id: string;
          created_at?: string;
          document_id?: string | null;
          fatto?: boolean;
          fatto_at?: string | null;
          fatto_da?: string | null;
          id?: string;
          nota?: string | null;
          office_id: string;
          ordine?: number;
          voce: string;
        };
        Update: {
          case_id?: string;
          created_at?: string;
          document_id?: string | null;
          fatto?: boolean;
          fatto_at?: string | null;
          fatto_da?: string | null;
          id?: string;
          nota?: string | null;
          office_id?: string;
          ordine?: number;
          voce?: string;
        };
        Relationships: [
          {
            foreignKeyName: "case_checklist_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "case_checklist_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "case_checklist_fatto_da_fkey";
            columns: ["fatto_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "case_checklist_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      cases: {
        Row: {
          client_id: string;
          codice_esterno: string | null;
          compenso: number | null;
          created_at: string;
          created_by: string | null;
          data_apertura: string;
          descrizione: string | null;
          eliminato_at: string | null;
          eliminato_da: string | null;
          id: string;
          office_id: string;
          prossima_scadenza: string | null;
          riferimento_esterno: string | null;
          stato: Database["public"]["Enums"]["stato_pratica"];
          tipo: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          codice_esterno?: string | null;
          compenso?: number | null;
          created_at?: string;
          created_by?: string | null;
          data_apertura?: string;
          descrizione?: string | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          id?: string;
          office_id: string;
          prossima_scadenza?: string | null;
          riferimento_esterno?: string | null;
          stato?: Database["public"]["Enums"]["stato_pratica"];
          tipo: string;
          updated_at?: string;
        };
        Update: {
          client_id?: string;
          codice_esterno?: string | null;
          compenso?: number | null;
          created_at?: string;
          created_by?: string | null;
          data_apertura?: string;
          descrizione?: string | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          id?: string;
          office_id?: string;
          prossima_scadenza?: string | null;
          riferimento_esterno?: string | null;
          stato?: Database["public"]["Enums"]["stato_pratica"];
          tipo?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cases_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cases_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cases_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cases_eliminato_da_fkey";
            columns: ["eliminato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cases_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      checklist_templates: {
        Row: {
          id: string;
          office_id: string | null;
          tipo_pratica: string;
          updated_at: string;
          voci: string[];
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          office_id?: string | null;
          tipo_pratica: string;
          updated_at?: string;
          voci?: string[];
        };
        Update: {
          id?: string;
          office_id?: string | null;
          tipo_pratica?: string;
          updated_at?: string;
          voci?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "checklist_templates_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      client_notes: {
        Row: {
          author_id: string | null;
          case_id: string | null;
          client_id: string;
          codice_esterno: string | null;
          created_at: string;
          data_visita: string;
          id: string;
          numero: number;
          office_id: string;
          origine: Database["public"]["Enums"]["origine_nota"];
          rettifica_di: string | null;
          testo: string;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string | null;
          case_id?: string | null;
          client_id: string;
          codice_esterno?: string | null;
          created_at?: string;
          data_visita?: string;
          id?: string;
          numero: number;
          office_id: string;
          origine?: Database["public"]["Enums"]["origine_nota"];
          rettifica_di?: string | null;
          testo: string;
        };
        Update: {
          author_id?: string | null;
          case_id?: string | null;
          client_id?: string;
          codice_esterno?: string | null;
          created_at?: string;
          data_visita?: string;
          id?: string;
          numero?: number;
          office_id?: string;
          origine?: Database["public"]["Enums"]["origine_nota"];
          rettifica_di?: string | null;
          testo?: string;
        };
        Relationships: [
          {
            foreignKeyName: "client_notes_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "client_notes_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "client_notes_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "client_notes_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "client_notes_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "client_notes_rettifica_di_fkey";
            columns: ["rettifica_di"];
            isOneToOne: false;
            referencedRelation: "client_notes";
            referencedColumns: ["id"];
          },
        ];
      };
      clients: {
        Row: {
          ai_riassunto: string | null;
          ai_riassunto_at: string | null;
          ai_riassunto_note: number | null;
          cap: string | null;
          citta: string | null;
          cittadinanza: string | null;
          codice: number;
          codice_esterno: string | null;
          codice_fiscale: string | null;
          cognome: string;
          consenso_privacy: boolean;
          consenso_privacy_data: string | null;
          created_at: string;
          created_by: string | null;
          data_nascita: string | null;
          eliminato_at: string | null;
          eliminato_da: string | null;
          email: string | null;
          id: string;
          indirizzo: string | null;
          lingua_preferita: string;
          luogo_nascita: string | null;
          nome: string;
          note_generali: string | null;
          office_id: string;
          passaporto_numero: string | null;
          passaporto_scadenza: string | null;
          permesso_numero: string | null;
          permesso_scadenza: string | null;
          permesso_tipo: string | null;
          search_text: string | null;
          sesso: string | null;
          stato_civile: string | null;
          tags: string[];
          telefono: string | null;
          updated_at: string;
          whatsapp_attivo: boolean;
        };
        ComputedFields: never;
        Insert: {
          ai_riassunto?: string | null;
          ai_riassunto_at?: string | null;
          ai_riassunto_note?: number | null;
          cap?: string | null;
          citta?: string | null;
          cittadinanza?: string | null;
          codice?: number;
          codice_esterno?: string | null;
          codice_fiscale?: string | null;
          cognome: string;
          consenso_privacy?: boolean;
          consenso_privacy_data?: string | null;
          created_at?: string;
          created_by?: string | null;
          data_nascita?: string | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          email?: string | null;
          id?: string;
          indirizzo?: string | null;
          lingua_preferita?: string;
          luogo_nascita?: string | null;
          nome: string;
          note_generali?: string | null;
          office_id: string;
          passaporto_numero?: string | null;
          passaporto_scadenza?: string | null;
          permesso_numero?: string | null;
          permesso_scadenza?: string | null;
          permesso_tipo?: string | null;
          search_text?: never;
          sesso?: string | null;
          stato_civile?: string | null;
          tags?: string[];
          telefono?: string | null;
          updated_at?: string;
          whatsapp_attivo?: boolean;
        };
        Update: {
          ai_riassunto?: string | null;
          ai_riassunto_at?: string | null;
          ai_riassunto_note?: number | null;
          cap?: string | null;
          citta?: string | null;
          cittadinanza?: string | null;
          codice?: number;
          codice_esterno?: string | null;
          codice_fiscale?: string | null;
          cognome?: string;
          consenso_privacy?: boolean;
          consenso_privacy_data?: string | null;
          created_at?: string;
          created_by?: string | null;
          data_nascita?: string | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          email?: string | null;
          id?: string;
          indirizzo?: string | null;
          lingua_preferita?: string;
          luogo_nascita?: string | null;
          nome?: string;
          note_generali?: string | null;
          office_id?: string;
          passaporto_numero?: string | null;
          passaporto_scadenza?: string | null;
          permesso_numero?: string | null;
          permesso_scadenza?: string | null;
          permesso_tipo?: string | null;
          search_text?: never;
          sesso?: string | null;
          stato_civile?: string | null;
          tags?: string[];
          telefono?: string | null;
          updated_at?: string;
          whatsapp_attivo?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "clients_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clients_eliminato_da_fkey";
            columns: ["eliminato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clients_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      conversazioni_wa: {
        Row: {
          client_id: string | null;
          da_gestire: number;
          nome_profilo: string | null;
          office_id: string;
          telefono: string;
          ultima_direzione: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at: string | null;
          ultimo_testo: string | null;
          ultimo_tipo: string | null;
        };
        ComputedFields: never;
        Insert: {
          client_id?: string | null;
          da_gestire?: number;
          nome_profilo?: string | null;
          office_id: string;
          telefono: string;
          ultima_direzione?: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at?: string | null;
          ultimo_testo?: string | null;
          ultimo_tipo?: string | null;
        };
        Update: {
          client_id?: string | null;
          da_gestire?: number;
          nome_profilo?: string | null;
          office_id?: string;
          telefono?: string;
          ultima_direzione?: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at?: string | null;
          ultimo_testo?: string | null;
          ultimo_tipo?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "conversazioni_wa_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversazioni_wa_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversazioni_wa_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      document_templates: {
        Row: {
          attivo: boolean;
          corpo: string;
          created_at: string;
          descrizione: string | null;
          id: string;
          nome: string;
          office_id: string | null;
          richiede_pratica: boolean;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attivo?: boolean;
          corpo?: string;
          created_at?: string;
          descrizione?: string | null;
          id?: string;
          nome: string;
          office_id?: string | null;
          richiede_pratica?: boolean;
          updated_at?: string;
        };
        Update: {
          attivo?: boolean;
          corpo?: string;
          created_at?: string;
          descrizione?: string | null;
          id?: string;
          nome?: string;
          office_id?: string | null;
          richiede_pratica?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "document_templates_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      documents: {
        Row: {
          ai_riepilogo: string | null;
          ai_tipo_documento: string | null;
          backup_at: string | null;
          case_id: string | null;
          client_id: string;
          codice_esterno: string | null;
          created_at: string;
          dimensione: number | null;
          eliminato_at: string | null;
          eliminato_da: string | null;
          folder_id: string | null;
          id: string;
          mime_type: string | null;
          nome: string;
          office_id: string;
          origine: string;
          storage_path: string;
          uploaded_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_riepilogo?: string | null;
          ai_tipo_documento?: string | null;
          backup_at?: string | null;
          case_id?: string | null;
          client_id: string;
          codice_esterno?: string | null;
          created_at?: string;
          dimensione?: number | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          folder_id?: string | null;
          id?: string;
          mime_type?: string | null;
          nome: string;
          office_id: string;
          origine?: string;
          storage_path: string;
          uploaded_by?: string | null;
        };
        Update: {
          ai_riepilogo?: string | null;
          ai_tipo_documento?: string | null;
          backup_at?: string | null;
          case_id?: string | null;
          client_id?: string;
          codice_esterno?: string | null;
          created_at?: string;
          dimensione?: number | null;
          eliminato_at?: string | null;
          eliminato_da?: string | null;
          folder_id?: string | null;
          id?: string;
          mime_type?: string | null;
          nome?: string;
          office_id?: string;
          origine?: string;
          storage_path?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "documents_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_eliminato_da_fkey";
            columns: ["eliminato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      folders: {
        Row: {
          client_id: string;
          created_at: string;
          id: string;
          nome: string;
          office_id: string;
          parent_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          created_at?: string;
          id?: string;
          nome: string;
          office_id: string;
          parent_id?: string | null;
        };
        Update: {
          client_id?: string;
          created_at?: string;
          id?: string;
          nome?: string;
          office_id?: string;
          parent_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "folders_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "folders_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "folders_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "folders_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "folders";
            referencedColumns: ["id"];
          },
        ];
      };
      impostazioni_rete: {
        Row: {
          aggiornato_at: string;
          aggiornato_da: string | null;
          chiave: string;
          valore: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          aggiornato_at?: string;
          aggiornato_da?: string | null;
          chiave: string;
          valore: NonNullable<Json>;
        };
        Update: {
          aggiornato_at?: string;
          aggiornato_da?: string | null;
          chiave?: string;
          valore?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "impostazioni_rete_aggiornato_da_fkey";
            columns: ["aggiornato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      office_secrets: {
        Row: {
          callbell_api_token: string | null;
          callbell_webhook_token: string | null;
          office_id: string;
          pec_password_cifrata: string | null;
          pec_uid_arrivo: number;
          pec_uid_inviate: number;
          pec_uidvalidity: string | null;
          wa_access_token: string | null;
        };
        ComputedFields: never;
        Insert: {
          callbell_api_token?: string | null;
          callbell_webhook_token?: string | null;
          office_id: string;
          pec_password_cifrata?: string | null;
          pec_uid_arrivo?: number;
          pec_uid_inviate?: number;
          pec_uidvalidity?: string | null;
          wa_access_token?: string | null;
        };
        Update: {
          callbell_api_token?: string | null;
          callbell_webhook_token?: string | null;
          office_id?: string;
          pec_password_cifrata?: string | null;
          pec_uid_arrivo?: number;
          pec_uid_inviate?: number;
          pec_uidvalidity?: string | null;
          wa_access_token?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "office_secrets_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: true;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      offices: {
        Row: {
          ai_istruzioni: string;
          ai_risposta_automatica: boolean;
          attiva: boolean;
          callbell_channel_uuid: string | null;
          citta: string | null;
          created_at: string;
          email: string | null;
          id: string;
          indirizzo: string | null;
          nome: string;
          pec_errore: string | null;
          pec_imap_host: string | null;
          pec_indirizzo: string | null;
          pec_leggi_dal: string | null;
          pec_smtp_host: string | null;
          pec_ultimo_controllo: string | null;
          telefono: string | null;
          wa_numero_visualizzato: string | null;
          wa_phone_number_id: string | null;
          wa_provider: string;
        };
        ComputedFields: never;
        Insert: {
          ai_istruzioni?: string;
          ai_risposta_automatica?: boolean;
          attiva?: boolean;
          callbell_channel_uuid?: string | null;
          citta?: string | null;
          created_at?: string;
          email?: string | null;
          id?: string;
          indirizzo?: string | null;
          nome: string;
          pec_errore?: string | null;
          pec_imap_host?: string | null;
          pec_indirizzo?: string | null;
          pec_leggi_dal?: string | null;
          pec_smtp_host?: string | null;
          pec_ultimo_controllo?: string | null;
          telefono?: string | null;
          wa_numero_visualizzato?: string | null;
          wa_phone_number_id?: string | null;
          wa_provider?: string;
        };
        Update: {
          ai_istruzioni?: string;
          ai_risposta_automatica?: boolean;
          attiva?: boolean;
          callbell_channel_uuid?: string | null;
          citta?: string | null;
          created_at?: string;
          email?: string | null;
          id?: string;
          indirizzo?: string | null;
          nome?: string;
          pec_errore?: string | null;
          pec_imap_host?: string | null;
          pec_indirizzo?: string | null;
          pec_leggi_dal?: string | null;
          pec_smtp_host?: string | null;
          pec_ultimo_controllo?: string | null;
          telefono?: string | null;
          wa_numero_visualizzato?: string | null;
          wa_phone_number_id?: string | null;
          wa_provider?: string;
        };
        Relationships: [];
      };
      opportunita: {
        Row: {
          appointment_id: string | null;
          assegnato_a: string | null;
          canale: string | null;
          case_id: string | null;
          chiusa_at: string | null;
          client_id: string | null;
          created_at: string;
          created_by: string | null;
          fase: Database["public"]["Enums"]["fase_pipeline"];
          fase_dal: string;
          id: string;
          motivo_perso: string | null;
          nominativo: string | null;
          note: string | null;
          office_id: string;
          origine: string;
          prossimo_contatto: string | null;
          servizio: string | null;
          telefono: string | null;
          updated_at: string;
          valore: number | null;
        };
        ComputedFields: never;
        Insert: {
          appointment_id?: string | null;
          assegnato_a?: string | null;
          canale?: string | null;
          case_id?: string | null;
          chiusa_at?: string | null;
          client_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          fase?: Database["public"]["Enums"]["fase_pipeline"];
          fase_dal?: string;
          id?: string;
          motivo_perso?: string | null;
          nominativo?: string | null;
          note?: string | null;
          office_id?: string;
          origine?: string;
          prossimo_contatto?: string | null;
          servizio?: string | null;
          telefono?: string | null;
          updated_at?: string;
          valore?: number | null;
        };
        Update: {
          appointment_id?: string | null;
          assegnato_a?: string | null;
          canale?: string | null;
          case_id?: string | null;
          chiusa_at?: string | null;
          client_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          fase?: Database["public"]["Enums"]["fase_pipeline"];
          fase_dal?: string;
          id?: string;
          motivo_perso?: string | null;
          nominativo?: string | null;
          note?: string | null;
          office_id?: string;
          origine?: string;
          prossimo_contatto?: string | null;
          servizio?: string | null;
          telefono?: string | null;
          updated_at?: string;
          valore?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "opportunita_appointment_id_fkey";
            columns: ["appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_assegnato_a_fkey";
            columns: ["assegnato_a"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      opportunita_storico: {
        Row: {
          a: Database["public"]["Enums"]["fase_pipeline"];
          automatico: boolean;
          created_at: string;
          da: Database["public"]["Enums"]["fase_pipeline"] | null;
          id: number;
          office_id: string;
          opportunita_id: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          a: Database["public"]["Enums"]["fase_pipeline"];
          automatico?: boolean;
          created_at?: string;
          da?: Database["public"]["Enums"]["fase_pipeline"] | null;
          id?: number;
          office_id: string;
          opportunita_id: string;
          user_id?: string | null;
        };
        Update: {
          a?: Database["public"]["Enums"]["fase_pipeline"];
          automatico?: boolean;
          created_at?: string;
          da?: Database["public"]["Enums"]["fase_pipeline"] | null;
          id?: number;
          office_id?: string;
          opportunita_id?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "opportunita_storico_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_storico_opportunita_id_fkey";
            columns: ["opportunita_id"];
            isOneToOne: false;
            referencedRelation: "opportunita";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "opportunita_storico_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          anno: number;
          annullato: boolean;
          annullato_at: string | null;
          annullato_da: string | null;
          annullato_motivo: string | null;
          case_id: string | null;
          client_id: string;
          codice_esterno: string | null;
          created_at: string;
          data: string;
          descrizione: string | null;
          id: string;
          importo: number;
          incassato_da: string | null;
          metodo: Database["public"]["Enums"]["metodo_pagamento"];
          numero_ricevuta: number | null;
          office_id: string;
        };
        ComputedFields: never;
        Insert: {
          anno: number;
          annullato?: boolean;
          annullato_at?: string | null;
          annullato_da?: string | null;
          annullato_motivo?: string | null;
          case_id?: string | null;
          client_id: string;
          codice_esterno?: string | null;
          created_at?: string;
          data?: string;
          descrizione?: string | null;
          id?: string;
          importo: number;
          incassato_da?: string | null;
          metodo?: Database["public"]["Enums"]["metodo_pagamento"];
          numero_ricevuta?: number | null;
          office_id: string;
        };
        Update: {
          anno?: number;
          annullato?: boolean;
          annullato_at?: string | null;
          annullato_da?: string | null;
          annullato_motivo?: string | null;
          case_id?: string | null;
          client_id?: string;
          codice_esterno?: string | null;
          created_at?: string;
          data?: string;
          descrizione?: string | null;
          id?: string;
          importo?: number;
          incassato_da?: string | null;
          metodo?: Database["public"]["Enums"]["metodo_pagamento"];
          numero_ricevuta?: number | null;
          office_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payments_annullato_da_fkey";
            columns: ["annullato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_incassato_da_fkey";
            columns: ["incassato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      pec_messaggi: {
        Row: {
          ai_motivo: string | null;
          ai_riassunto: string | null;
          allegati: NonNullable<Json>;
          case_id: string | null;
          client_id: string | null;
          created_at: string;
          data: string;
          destinatari: string[];
          direzione: string;
          id: string;
          message_id: string;
          mittente: string | null;
          office_id: string;
          oggetto: string | null;
          riferimento: string | null;
          smistamento: string;
          sollecito_id: string | null;
          storage_path: string | null;
          testo: string | null;
          tipo: string;
        };
        ComputedFields: never;
        Insert: {
          ai_motivo?: string | null;
          ai_riassunto?: string | null;
          allegati?: NonNullable<Json>;
          case_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          data?: string;
          destinatari?: string[];
          direzione: string;
          id?: string;
          message_id: string;
          mittente?: string | null;
          office_id: string;
          oggetto?: string | null;
          riferimento?: string | null;
          smistamento?: string;
          sollecito_id?: string | null;
          storage_path?: string | null;
          testo?: string | null;
          tipo: string;
        };
        Update: {
          ai_motivo?: string | null;
          ai_riassunto?: string | null;
          allegati?: NonNullable<Json>;
          case_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          data?: string;
          destinatari?: string[];
          direzione?: string;
          id?: string;
          message_id?: string;
          mittente?: string | null;
          office_id?: string;
          oggetto?: string | null;
          riferimento?: string | null;
          smistamento?: string;
          sollecito_id?: string | null;
          storage_path?: string | null;
          testo?: string | null;
          tipo?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pec_messaggi_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_messaggi_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_messaggi_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_messaggi_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      pec_solleciti: {
        Row: {
          allegati: string[];
          attivo: boolean;
          case_id: string | null;
          client_id: string;
          created_at: string;
          created_by: string | null;
          destinatario: string;
          id: string;
          intervallo_giorni: number;
          invii: number;
          modalita: string;
          motivo_stop: string | null;
          office_id: string;
          oggetto: string;
          prossimo_invio: string;
          testo: string;
          ultimo_invio: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          allegati?: string[];
          attivo?: boolean;
          case_id?: string | null;
          client_id: string;
          created_at?: string;
          created_by?: string | null;
          destinatario: string;
          id?: string;
          intervallo_giorni?: number;
          invii?: number;
          modalita?: string;
          motivo_stop?: string | null;
          office_id: string;
          oggetto: string;
          prossimo_invio: string;
          testo: string;
          ultimo_invio?: string | null;
          updated_at?: string;
        };
        Update: {
          allegati?: string[];
          attivo?: boolean;
          case_id?: string | null;
          client_id?: string;
          created_at?: string;
          created_by?: string | null;
          destinatario?: string;
          id?: string;
          intervallo_giorni?: number;
          invii?: number;
          modalita?: string;
          motivo_stop?: string | null;
          office_id?: string;
          oggetto?: string;
          prossimo_invio?: string;
          testo?: string;
          ultimo_invio?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pec_solleciti_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_solleciti_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_solleciti_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_solleciti_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pec_solleciti_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          attivo: boolean;
          created_at: string;
          email: string | null;
          id: string;
          nome_completo: string;
          office_id: string | null;
          ruolo: Database["public"]["Enums"]["ruolo_utente"];
        };
        ComputedFields: never;
        Insert: {
          attivo?: boolean;
          created_at?: string;
          email?: string | null;
          id: string;
          nome_completo?: string;
          office_id?: string | null;
          ruolo?: Database["public"]["Enums"]["ruolo_utente"];
        };
        Update: {
          attivo?: boolean;
          created_at?: string;
          email?: string | null;
          id?: string;
          nome_completo?: string;
          office_id?: string | null;
          ruolo?: Database["public"]["Enums"]["ruolo_utente"];
        };
        Relationships: [
          {
            foreignKeyName: "profiles_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      profili_sedi: {
        Row: {
          created_at: string;
          office_id: string;
          profile_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          office_id: string;
          profile_id: string;
        };
        Update: {
          created_at?: string;
          office_id?: string;
          profile_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profili_sedi_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "profili_sedi_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      tasks: {
        Row: {
          assegnato_a: string | null;
          case_id: string | null;
          client_id: string | null;
          codice_esterno: string | null;
          completato_at: string | null;
          completato_da: string | null;
          created_at: string;
          created_by: string | null;
          descrizione: string | null;
          id: string;
          office_id: string;
          origine: string;
          priorita: Database["public"]["Enums"]["priorita"];
          scadenza: string | null;
          stato: Database["public"]["Enums"]["stato_attivita"];
          titolo: string;
        };
        ComputedFields: never;
        Insert: {
          assegnato_a?: string | null;
          case_id?: string | null;
          client_id?: string | null;
          codice_esterno?: string | null;
          completato_at?: string | null;
          completato_da?: string | null;
          created_at?: string;
          created_by?: string | null;
          descrizione?: string | null;
          id?: string;
          office_id?: string;
          origine?: string;
          priorita?: Database["public"]["Enums"]["priorita"];
          scadenza?: string | null;
          stato?: Database["public"]["Enums"]["stato_attivita"];
          titolo: string;
        };
        Update: {
          assegnato_a?: string | null;
          case_id?: string | null;
          client_id?: string | null;
          codice_esterno?: string | null;
          completato_at?: string | null;
          completato_da?: string | null;
          created_at?: string;
          created_by?: string | null;
          descrizione?: string | null;
          id?: string;
          office_id?: string;
          origine?: string;
          priorita?: Database["public"]["Enums"]["priorita"];
          scadenza?: string | null;
          stato?: Database["public"]["Enums"]["stato_attivita"];
          titolo?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tasks_assegnato_a_fkey";
            columns: ["assegnato_a"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_completato_da_fkey";
            columns: ["completato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      tentativi_accesso: {
        Row: {
          creato_at: string;
          dispositivo: string | null;
          email: string;
          id: number;
          ip: string | null;
          riuscito: boolean;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          creato_at?: string;
          dispositivo?: string | null;
          email: string;
          id?: never;
          ip?: string | null;
          riuscito: boolean;
          user_id?: string | null;
        };
        Update: {
          creato_at?: string;
          dispositivo?: string | null;
          email?: string;
          id?: never;
          ip?: string | null;
          riuscito?: boolean;
          user_id?: string | null;
        };
        Relationships: [];
      };
      whatsapp_messages: {
        Row: {
          ai_bozza: string | null;
          ai_categoria: string | null;
          ai_gestito: boolean;
          ai_motivo: string | null;
          canale_office_id: string | null;
          client_id: string | null;
          created_at: string;
          da_gestire: boolean;
          direzione: Database["public"]["Enums"]["direzione_msg"];
          document_id: string | null;
          id: string;
          inviato_da: string | null;
          media_mime: string | null;
          media_path: string | null;
          nome_profilo: string | null;
          office_id: string;
          stato_invio: string | null;
          telefono: string;
          testo: string | null;
          tipo: string;
          wa_message_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_bozza?: string | null;
          ai_categoria?: string | null;
          ai_gestito?: boolean;
          ai_motivo?: string | null;
          canale_office_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          da_gestire?: boolean;
          direzione: Database["public"]["Enums"]["direzione_msg"];
          document_id?: string | null;
          id?: string;
          inviato_da?: string | null;
          media_mime?: string | null;
          media_path?: string | null;
          nome_profilo?: string | null;
          office_id: string;
          stato_invio?: string | null;
          telefono: string;
          testo?: string | null;
          tipo?: string;
          wa_message_id?: string | null;
        };
        Update: {
          ai_bozza?: string | null;
          ai_categoria?: string | null;
          ai_gestito?: boolean;
          ai_motivo?: string | null;
          canale_office_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          da_gestire?: boolean;
          direzione?: Database["public"]["Enums"]["direzione_msg"];
          document_id?: string | null;
          id?: string;
          inviato_da?: string | null;
          media_mime?: string | null;
          media_path?: string | null;
          nome_profilo?: string | null;
          office_id?: string;
          stato_invio?: string | null;
          telefono?: string;
          testo?: string | null;
          tipo?: string;
          wa_message_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_canale_office_id_fkey";
            columns: ["canale_office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "whatsapp_messages_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "whatsapp_messages_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "whatsapp_messages_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "whatsapp_messages_inviato_da_fkey";
            columns: ["inviato_da"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "whatsapp_messages_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      conversazioni_whatsapp: {
        Row: {
          client_id: string | null;
          da_gestire: number;
          nome_profilo: string | null;
          office_id: string;
          telefono: string;
          ultima_direzione: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at: string | null;
          ultimo_testo: string | null;
          ultimo_tipo: string | null;
        };
        ComputedFields: never;
        Insert: {
          client_id?: string | null;
          da_gestire?: number | null;
          nome_profilo?: string | null;
          office_id?: string | null;
          telefono?: string | null;
          ultima_direzione?: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at?: string | null;
          ultimo_testo?: string | null;
          ultimo_tipo?: string | null;
        };
        Update: {
          client_id?: string | null;
          da_gestire?: number | null;
          nome_profilo?: string | null;
          office_id?: string | null;
          telefono?: string | null;
          ultima_direzione?: Database["public"]["Enums"]["direzione_msg"] | null;
          ultimo_at?: string | null;
          ultimo_testo?: string | null;
          ultimo_tipo?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "conversazioni_wa_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversazioni_wa_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "scadenze_permessi";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversazioni_wa_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
      scadenze_permessi: {
        Row: {
          cognome: string;
          giorni_mancanti: number | null;
          id: string;
          nome: string;
          office_id: string;
          permesso_scadenza: string | null;
          permesso_tipo: string | null;
          telefono: string | null;
        };
        ComputedFields: never;
        Insert: {
          cognome?: string | null;
          giorni_mancanti?: never;
          id?: string | null;
          nome?: string | null;
          office_id?: string | null;
          permesso_scadenza?: string | null;
          permesso_tipo?: string | null;
          telefono?: string | null;
        };
        Update: {
          cognome?: string | null;
          giorni_mancanti?: never;
          id?: string | null;
          nome?: string | null;
          office_id?: string | null;
          permesso_scadenza?: string | null;
          permesso_tipo?: string | null;
          telefono?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "clients_office_id_fkey";
            columns: ["office_id"];
            isOneToOne: false;
            referencedRelation: "offices";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      aggiorna_conversazione_wa: { Args: { o: string; t: string }; Returns: undefined };
      aggiungi_etichette: { Args: { dati: Json }; Returns: number };
      cambia_sede_attiva: { Args: { sede: string }; Returns: undefined };
      can_access_office: { Args: { target: string }; Returns: boolean };
      cerca_clienti: {
        Args: { nel_diario?: boolean; termini: string[] };
        Returns: {
          ai_riassunto: string | null;
          ai_riassunto_at: string | null;
          ai_riassunto_note: number | null;
          cap: string | null;
          citta: string | null;
          cittadinanza: string | null;
          codice: number;
          codice_esterno: string | null;
          codice_fiscale: string | null;
          cognome: string;
          consenso_privacy: boolean;
          consenso_privacy_data: string | null;
          created_at: string;
          created_by: string | null;
          data_nascita: string | null;
          eliminato_at: string | null;
          eliminato_da: string | null;
          email: string | null;
          id: string;
          indirizzo: string | null;
          lingua_preferita: string;
          luogo_nascita: string | null;
          nome: string;
          note_generali: string | null;
          office_id: string;
          passaporto_numero: string | null;
          passaporto_scadenza: string | null;
          permesso_numero: string | null;
          permesso_scadenza: string | null;
          permesso_tipo: string | null;
          search_text: string | null;
          sesso: string | null;
          stato_civile: string | null;
          tags: string[];
          telefono: string | null;
          updated_at: string;
          whatsapp_attivo: boolean;
        }[];
        SetofOptions: {
          from: "*";
          to: "clients";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      cestina_cliente: { Args: { cliente: string }; Returns: undefined };
      cestina_documento: { Args: { documento: string }; Returns: undefined };
      cestina_pratica: { Args: { pratica: string }; Returns: undefined };
      cestino_elenco: {
        Args: Record<PropertyKey, never>;
        Returns: {
          client_id: string;
          cliente_nome: string;
          descrizione: string;
          eliminato_at: string;
          eliminato_da_nome: string;
          giorni_rimasti: number;
          id: string;
          tipo: string;
        }[];
      };
      cliente_nel_cestino: { Args: { cliente: string }; Returns: boolean };
      current_office_id: { Args: Record<PropertyKey, never>; Returns: string };
      current_ruolo: { Args: Record<PropertyKey, never>; Returns: Database["public"]["Enums"]["ruolo_utente"] };
      documenti_cestino: {
        Args: { cliente?: string };
        Returns: {
          client_id: string;
          cliente_nome: string;
          dimensione: number;
          eliminato_at: string;
          eliminato_da_nome: string;
          giorni_rimasti: number;
          id: string;
          nome: string;
        }[];
      };
      elimina_pagamento_storico: { Args: { id_pagamento: string }; Returns: undefined };
      file_di_documento_accessibile: { Args: { percorso: string }; Returns: boolean };
      file_registrato: { Args: { percorso: string }; Returns: boolean };
      id_clienti_cestino: { Args: Record<PropertyKey, never>; Returns: string[] };
      id_pratiche_cestino: { Args: Record<PropertyKey, never>; Returns: string[] };
      ids_per_parola: { Args: { nel_diario: boolean; w: string }; Returns: string[] };
      is_admin_rete: { Args: Record<PropertyKey, never>; Returns: boolean };
      mfa_ok: { Args: Record<PropertyKey, never>; Returns: boolean };
      modifica_pagamento_storico: {
        Args: {
          id_pagamento: string;
          nuova_data: string;
          nuova_descrizione: string;
          nuovo_importo: number;
          nuovo_metodo: Database["public"]["Enums"]["metodo_pagamento"];
        };
        Returns: undefined;
      };
      pratica_nel_cestino: { Args: { pratica: string }; Returns: boolean };
      puo_gestire_modello: { Args: { target: string }; Returns: boolean };
      ripristina_cliente: { Args: { cliente: string }; Returns: undefined };
      ripristina_documento: { Args: { documento: string }; Returns: undefined };
      ripristina_pratica: { Args: { pratica: string }; Returns: undefined };
      show_limit: { Args: Record<PropertyKey, never>; Returns: number };
      show_trgm: { Args: { "": string }; Returns: string[] };
      sposta_cliente_sede: { Args: { cliente: string; sede: string }; Returns: undefined };
      sposta_nota_pratica: { Args: { nota: string; pratica: string }; Returns: undefined };
      testo_etichette: { Args: { tags: string[] }; Returns: string };
      uffici_accessibili: { Args: Record<PropertyKey, never>; Returns: string[] };
      unaccent: { Args: { "": string }; Returns: string };
    };
    Enums: {
      direzione_msg: "in" | "out";
      fase_pipeline: "nuovo" | "da_richiamare" | "consulenza_fissata" | "consulenza_fatta" | "pratica_aperta" | "perso";
      metodo_pagamento: "contanti" | "pos" | "bonifico" | "assegno" | "altro";
      origine_nota: "manuale" | "whatsapp" | "ai" | "sistema";
      priorita: "bassa" | "normale" | "alta";
      ruolo_utente: "admin_rete" | "titolare" | "operatore";
      stato_appuntamento: "programmato" | "confermato" | "completato" | "annullato" | "non_presentato";
      stato_attivita: "da_fare" | "fatto";
      stato_pratica: "aperta" | "in_attesa_documenti" | "presentata" | "in_lavorazione" | "conclusa_positiva" | "conclusa_negativa" | "archiviata";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      direzione_msg: ["in", "out"],
      fase_pipeline: ["nuovo", "da_richiamare", "consulenza_fissata", "consulenza_fatta", "pratica_aperta", "perso"],
      metodo_pagamento: ["contanti", "pos", "bonifico", "assegno", "altro"],
      origine_nota: ["manuale", "whatsapp", "ai", "sistema"],
      priorita: ["bassa", "normale", "alta"],
      ruolo_utente: ["admin_rete", "titolare", "operatore"],
      stato_appuntamento: ["programmato", "confermato", "completato", "annullato", "non_presentato"],
      stato_attivita: ["da_fare", "fatto"],
      stato_pratica: ["aperta", "in_attesa_documenti", "presentata", "in_lavorazione", "conclusa_positiva", "conclusa_negativa", "archiviata"],
    },
  },
} as const;
