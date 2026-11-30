import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Lofibill API")
    .setDescription("Lofibill billing and subscription API")
    .setVersion("1.0")
    .build();

  SwaggerModule.setup("docs", app, () => {
    const document = SwaggerModule.createDocument(app, config);
    // setup() serves the document outside Nest's router, so add its own route.
    document.paths["/docs-json"] = {
      get: {
        summary: "This OpenAPI document",
        responses: { "200": { description: "The OpenAPI document" } },
      },
    };
    return document;
  });
}
