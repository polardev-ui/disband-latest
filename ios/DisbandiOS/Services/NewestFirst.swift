import Supabase

extension PostgrestTransformBuilder {
    /**
     Newest first, in the order the database's indexes are kept.

     The client's own `order(_:ascending: false)` asks for "nulls last", which
     no index here is in: the server then read and sorted every message in the
     channel, checking permissions on each, to return fifty. In a busy channel
     that took 5 to 8 seconds and one load in four failed outright.
     */
    func newestFirst(_ column: String = "created_at") -> PostgrestTransformBuilder {
        order(column, ascending: false, nullsFirst: true)
    }
}
