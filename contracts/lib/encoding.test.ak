/// Encoding-convention regression tests (Aiken 1.1.24 / stdlib v4.0.0 —
/// conventions re-verified byte-identical under the v3→v4 migration; see
/// docs/VERIFIED_API_FACTS.md §stdlib v4 migration).
///
/// Ground truth established 2026-12-19 by cross-checking Aiken's serializer
/// against CSL (the ledger reference library, via @meshsdk/core-cst's
/// parseDatumCbor). Full findings: docs/VERIFIED_API_FACTS.md §CBOR.
///
/// KEEP THESE GREEN — they pin the byte-level conventions the TS SDK encoder
/// must match. Negative results (ledger-standard Option bytes are NOT
/// accepted by Aiken's typed deserializer) are documented in comments and
/// VERIFIED_API_FACTS.md, not kept as failing tests.

use aiken/builtin.{serialise_data, unconstr_fields, unconstr_index}
use aiken/cbor.{deserialise, serialise}
use aiken/collection/list

/// Aiken's OWN None bytes: d87a80 = Constr(1,[]) per CSL. The typed
/// deserializer must read them as None (the on-chain path).
test aiken_none_bytes_decode_as_none() {
  when deserialise(#"d87a80") is {
    Some(d) -> {
      expect o: Option<Int> = d
      o == None
    }
    None -> False
  }
}

/// Aiken's OWN Some(42) bytes: d8799f182aff = Constr(0,[42]) per CSL.
test aiken_some_bytes_decode_as_some() {
  when deserialise(#"d8799f182aff") is {
    Some(d) -> {
      expect o: Option<Int> = d
      o == Some(42)
    }
    None -> False
  }
}

/// Aiken's serialise output round-trips through deserialise (fixture
/// fidelity: test-built datums == validator-accepted datums).
test serialise_deserialise_roundtrip() {
  let bytes = serialise(Some(42))
  when deserialise(bytes) is {
    Some(d) -> {
      expect o: Option<Int> = d
      o == Some(42) && serialise(d) == bytes
    }
    None -> False
  }
}

/// serialise_data composes with deserialise (the datum-hashing path used
/// on-chain by find_datum).
test serialise_data_chain() {
  let bytes = serialise(Some(42))
  when deserialise(bytes) is {
    Some(d) -> {
      let d2 = serialise_data(d)
      when deserialise(d2) is {
        Some(d3) -> {
          expect o: Option<Int> = d3
          o == Some(42)
        }
        None -> False
      }
    }
    None -> False
  }
}

/// Golden primitives (match stdlib cbor.test.ak vectors):
test golden_int_42() {
  serialise(42) == #"182a"
}

test golden_tuple_is_indefinite_array() {
  // tuples serialize as LISTS — the Gendo stuck-funds lesson, pinned here
  serialise((1, 2)) == #"9f0102ff"
}

/// Constr-index semantics for guards: unconstr_index reads the alternative.
test unconstr_index_on_roundtrip() {
  let d = serialise_some_via_fixture()
  when deserialise(d) is {
    Some(datum) -> {
      // Some(42) = Constr(0,[42]) per CSL — index 0, one field
      unconstr_index(datum) == 0 && list.length(unconstr_fields(datum)) == 1
    }
    None -> False
  }
}

fn serialise_some_via_fixture() -> ByteArray {
  serialise(Some(42))
}