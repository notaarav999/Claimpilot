package com.claimpilot.shared.security;

import com.claimpilot.shared.config.ClaimPilotProperties;
import org.junit.jupiter.api.Test;

import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AesGcmFieldCipherTest {

    private static String key(int fill) {
        byte[] k = new byte[32];
        java.util.Arrays.fill(k, (byte) fill);
        return Base64.getEncoder().encodeToString(k);
    }

    private static AesGcmFieldCipher cipher(String current, Map<String, String> keys) {
        var security = new ClaimPilotProperties.Security("hmac", List.of(), keys, current, "", List.of());
        return new AesGcmFieldCipher(new ClaimPilotProperties(security, null, null, null, null, null, null, null,
                null, null));
    }

    @Test
    void roundTripsAndNeverStoresPlaintext() {
        var c = cipher("k1", Map.of("k1", key(1)));
        String stored = c.encrypt("policy.holder_email", "asha@example.test");
        assertThat(stored).startsWith("enc:v1:k1:").doesNotContain("asha").doesNotContain("example");
        assertThat(c.decrypt("policy.holder_email", stored)).isEqualTo("asha@example.test");
        assertThat(c.isEncrypted(stored)).isTrue();
    }

    @Test
    void sameValueEncryptsDifferentlyEachTime() {
        var c = cipher("k1", Map.of("k1", key(1)));
        assertThat(c.encrypt("x.y", "same")).isNotEqualTo(c.encrypt("x.y", "same"));
    }

    @Test
    void aValueMovedToAnotherColumnFailsToDecrypt() {
        var c = cipher("k1", Map.of("k1", key(1)));
        String stored = c.encrypt("policy.autopay_token", "tok_secret");
        assertThatThrownBy(() -> c.decrypt("claim.payout_token", stored)).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("altered");
    }

    @Test
    void tamperingIsDetected() {
        var c = cipher("k1", Map.of("k1", key(1)));
        String stored = c.encrypt("a.b", "value");
        char last = stored.charAt(stored.length() - 1);
        String tampered = stored.substring(0, stored.length() - 1) + (last == 'A' ? 'B' : 'A');
        assertThatThrownBy(() -> c.decrypt("a.b", tampered)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void legacyPlaintextAndNullPassThrough() {
        var c = cipher("k1", Map.of("k1", key(1)));
        assertThat(c.decrypt("a.b", "tok_visa_old")).isEqualTo("tok_visa_old");
        assertThat(c.isEncrypted("tok_visa_old")).isFalse();
        assertThat(c.encrypt("a.b", null)).isNull();
        assertThat(c.decrypt("a.b", null)).isNull();
    }

    @Test
    void rotationOldValuesStillReadAndNewWritesUseTheNewKey() {
        var before = cipher("k1", Map.of("k1", key(1)));
        String old = before.encrypt("a.b", "kept");
        var after = cipher("k2", Map.of("k1", key(1), "k2", key(2)));
        assertThat(after.decrypt("a.b", old)).isEqualTo("kept");
        assertThat(after.encrypt("a.b", "new")).startsWith("enc:v1:k2:");
        var onlyNew = cipher("k2", Map.of("k2", key(2)));
        assertThatThrownBy(() -> onlyNew.decrypt("a.b", old)).hasMessageContaining("no data key 'k1'");
    }

    @Test
    void refusesToStartWithoutAUsableKey() {
        assertThatThrownBy(() -> cipher("k1", Map.of())).hasMessageContaining("CLAIMPILOT_DATA_KEY");
        assertThatThrownBy(() -> cipher("k1", Map.of("k1", ""))).hasMessageContaining("CLAIMPILOT_DATA_KEY");
        assertThatThrownBy(() -> cipher("k1", Map.of("k1", Base64.getEncoder().encodeToString(new byte[16]))))
                .hasMessageContaining("32 bytes");
    }
}
