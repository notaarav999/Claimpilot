package com.claimpilot.shared.security;

/**
 * Application-level encryption for sensitive columns (payout and autopay tokens, holder name and email).
 * Repositories call it at the database boundary, so services and domain objects only ever see plaintext and the
 * database, its backups and its replicas only ever see ciphertext.
 */
public interface FieldCipher {

    /**
     * @param column a stable label such as {@code "policy.autopay_token"}; it is bound into the ciphertext, so a
     *               value copied into a different column fails to decrypt
     * @return the stored form, or null when {@code plain} is null
     */
    String encrypt(String column, String plain);

    /**
     * Reads a stored value. Values written before encryption was switched on carry no marker and are returned
     * unchanged, so rolling this out never needs a downtime window; {@link #isEncrypted} tells the backfill job
     * which rows are still plaintext.
     */
    String decrypt(String column, String stored);

    boolean isEncrypted(String stored);
}
