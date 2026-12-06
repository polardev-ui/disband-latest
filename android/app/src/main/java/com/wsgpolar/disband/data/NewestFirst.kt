package com.wsgpolar.disband.data

import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.PostgrestRequestBuilder

/**
 * Newest first, in the order the database's indexes are kept.
 *
 * The client's own descending order asks for "nulls last", which no index here
 * is in: the server then read and sorted every message in the channel, checking
 * permissions on each, to return fifty.
 */
fun PostgrestRequestBuilder.newestFirst(column: String = "created_at") =
    order(column, Order.DESCENDING, nullsFirst = true)
