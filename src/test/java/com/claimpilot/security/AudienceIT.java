package com.claimpilot.security;

import com.claimpilot.support.Api;
import com.claimpilot.support.ItBase;
import com.claimpilot.support.TestJwt;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;

/** With an audience configured, a validly signed token that was minted for some other API is a 401. */
@TestPropertySource(properties = "claimpilot.security.audience=claimpilot-api")
class AudienceIT extends ItBase {

    @Test
    void onlyTokensAddressedToThisApiAreAccepted() {
        Api right = Api.at(port).as(TestJwt.tokenFor("aud-user@it.example.test", "claimpilot-api"));
        Api wrong = Api.at(port).as(TestJwt.tokenFor("aud-user@it.example.test", "some-other-api"));
        Api none = Api.at(port).as(TestJwt.tokenFor("aud-user@it.example.test", null));
        right.get("/v1/me").expect(200);
        assertThat(wrong.get("/v1/me").expect(401).text("code")).isEqualTo("unauthenticated");
        none.get("/v1/me").expect(401);
    }
}
