import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Lofibill API")
    .setDescription("Lofibill billing and subscription API")
    .setVersion("1.0")
    .addCookieAuth("__Host-sid", undefined, "session")
    .addBearerAuth({ type: "http", scheme: "bearer" }, "api-key")
    .build();

  SwaggerModule.setup("docs", app, () => SwaggerModule.createDocument(app, config));
}
