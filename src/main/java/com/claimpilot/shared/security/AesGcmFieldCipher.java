package com.claimpilot.shared.security;

import com.claimpilot.shared.config.ClaimPilotProperties;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/**
 * AES-256-GCM. Stored form: {@code enc:v1:<keyId>:<base64url(iv || ciphertext || tag)>}.
 *
 * <ul>
 *   <li>A fresh random 96-bit IV per value, so equal plaintexts do not produce equal ciphertexts.</li>
 *   <li>The column label is authenticated as additional data (AAD): tampering, or moving a value to another
 *       column, makes decryption fail loudly instead of returning something plausible.</li>
 *   <li>The key id in the value supports rotation: new writes use {@code currentDataKeyId}, old values still
 *       decrypt with the key they were written under, and the backfill job re-encrypts at leisure.</li>
 * </ul>
 */
@Component
class AesGcmFieldCipher implements FieldCipher {

    private static final String PREFIX = "enc:v1:";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final Map<String, SecretKeySpec> keys = new HashMap<>();
    private final String currentId;
    private final SecureRandom random = new SecureRandom();

    AesGcmFieldCipher(ClaimPilotProperties props) {
        var security = props.security();
        security.dataKeys().forEach((id, b64) -> {
            if (b64 != null && !b64.isBlank()) {
                byte[] raw = Base64.getDecoder().decode(b64.strip());
                if (raw.length != 32) {
                    throw new IllegalStateException("data key '" + id + "' must be 32 bytes (base64), got " + raw.length);
                }
                keys.put(id, new SecretKeySpec(raw, "AES"));
            }
        });
        this.currentId = security.currentDataKeyId();
        if (!keys.containsKey(currentId)) {
            throw new IllegalStateException("claimpilot.security.data-keys." + currentId + " is not set. Generate one "
                    + "with `openssl rand -base64 32` and provide it as CLAIMPILOT_DATA_KEY; refusing to start "
                    + "without a key because sensitive columns would be stored in the clear.");
        }
    }

    @Override
    public String encrypt(String column, String plain) {
        if (plain == null) {
            return null;
        }
        try {
            byte[] iv = new byte[IV_BYTES];
            random.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, keys.get(currentId), new GCMParameterSpec(TAG_BITS, iv));
            c.updateAAD(column.getBytes(StandardCharsets.UTF_8));
            byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, out, 0, iv.length);
            System.arraycopy(ct, 0, out, iv.length, ct.length);
            return PREFIX + currentId + ":" + Base64.getUrlEncoder().withoutPadding().encodeToString(out);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("could not encrypt " + column, e);
        }
    }

    @Override
    public String decrypt(String column, String stored) {
        if (stored == null || !isEncrypted(stored)) {
            return stored;
        }
        try {
            String rest = stored.substring(PREFIX.length());
            int colon = rest.indexOf(':');
            String keyId = rest.substring(0, colon);
            SecretKeySpec key = keys.get(keyId);
            if (key == null) {
                throw new IllegalStateException("no data key '" + keyId + "' configured to read " + column);
            }
            byte[] all = Base64.getUrlDecoder().decode(rest.substring(colon + 1));
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, all, 0, IV_BYTES));
            c.updateAAD(column.getBytes(StandardCharsets.UTF_8));
            return new String(c.doFinal(all, IV_BYTES, all.length - IV_BYTES), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("could not decrypt " + column + " (wrong key, or the value was altered)", e);
        }
    }

    @Override
    public boolean isEncrypted(String stored) {
        return stored != null && stored.startsWith(PREFIX);
    }
}
