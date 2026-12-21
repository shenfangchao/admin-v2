# HTTP 请求和响应样本

从空库迁移后的隔离测试中抽取。按方法、路径模板和状态码各选一例。同一路径的不同例子可能来自不同用户或应用，不能直接串联。共覆盖 105 个方法与路径组合、143 组状态样本。

请求均省略公共请求头。query 为查询参数，body 为请求正文，result 为服务返回内容，status 是 HTTP 状态码。未出现 body 时此次请求没有正文。媒体上传为 multipart，读取文件返回二进制。示例中密钥、令牌、挑战及长字符串已替换，数组仅展示首项，total 等计数保持原值。示例出现的字段不一定必填，未出现的分支不能据此判为不支持。

## GET /api/v2/activities

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

## POST /api/v2/activities

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "title": "周末",
    "startAt": "2026-12-18T03:58:55.657Z",
    "endAt": "2026-12-18T04:58:55.657Z",
    "attributes": {
      "capacity": 2
    }
  },
  "result": {
    "data": {
      "id": "b6f68b02-1702-4442-8f6d-3cd0a43d4ebd",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "ownerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "kind": "activity",
      "section": null,
      "title": "周末",
      "subtitle": null,
      "description": null,
      "coverUrl": null,
      "locationName": null,
      "locationAddress": null,
      "latitude": null,
      "longitude": null,
      "startAt": "2026-12-18T03:58:55.657Z",
      "endAt": "2026-12-18T04:58:55.657Z",
      "scheduleLabel": null,
      "rating": null,
      "reviewCount": 0,
      "likeCount": 0,
      "favoriteCount": 0,
      "commentCount": 0,
      "isPaid": false,
      "price": "0",
      "currency": "COIN",
      "tags": [],
      "sortOrder": 0,
      "status": "published",
      "schemaVersion": 1,
      "attributes": {
        "capacity": 2
      },
      "publishedAt": "2026-12-18T02:58:55.660Z",
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.660Z",
      "updatedAt": "2026-12-18T02:58:55.660Z",
      "media": [],
      "comments": [],
      "joinedUsers": [
        {
          "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "externalId": null,
          "displayName": "Andy",
          "avatarUrl": null,
          "bio": "",
          "status": "active",
          "locale": null,
          "attributes": {
            "interests": []
          },
          "createdAt": "2026-12-18T02:58:54.453Z",
          "updatedAt": "2026-12-18T10:58:55.486Z"
        }
      ],
      "engagement": {
        "favoriteCount": 0,
        "participantCount": 1,
        "favorited": false,
        "joined": true
      }
    },
    "meta": {}
  }
}
```

## PUT /api/v2/activities/:id/participation

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "joined": true,
      "participantCount": 2,
      "joinedUsers": [
        {
          "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "externalId": null,
          "displayName": "Andy",
          "avatarUrl": null,
          "bio": "",
          "status": "active",
          "locale": null,
          "attributes": {
            "interests": []
          },
          "createdAt": "2026-12-18T02:58:54.453Z",
          "updatedAt": "2026-12-18T10:58:55.486Z"
        }
      ]
    },
    "meta": {}
  }
}
```

**HTTP 400**

```json
{
  "status": 400,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "活动已满员",
      "details": []
    },
    "meta": {
      "requestId": "763fbcd6-9d43-4e96-95c6-3c739a3b3e09"
    }
  }
}
```

## POST /api/v2/auth/apple

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "nonce": "<redacted>",
    "identityToken": "<redacted>"
  },
  "result": {
    "data": {
      "accessToken": "<redacted>",
      "refreshToken": "<redacted>",
      "expiresIn": 1800,
      "user": {
        "id": "cc2be6c7-0a11-48f0-a7fc-c020adb3122a",
        "displayName": "新用户",
        "bio": "",
        "avatarId": null,
        "avatarUrl": null,
        "createdAt": "2026-12-18T02:58:54.476Z"
      }
    },
    "meta": {
      "requestId": "0f1051fb-4bcc-4629-908c-7e04e7f3c9cb"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "body": {
    "nonce": "<redacted>",
    "identityToken": "<redacted>"
  },
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "15360e0b-d612-4a58-a0cf-3aac098325cb"
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {
    "nonce": "<redacted>",
    "expiresIn": 300,
    "identityToken": "<redacted>"
  },
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "未开放 Apple 新用户注册"
    },
    "meta": {
      "requestId": "b423d259-c119-47d4-bfea-2e7524ef55f3"
    }
  }
}
```

## POST /api/v2/auth/apple/nonce

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "nonce": "<redacted>",
      "expiresIn": 300
    },
    "meta": {
      "requestId": "423f1544-cd1b-475f-976e-6ba9cb1c77df"
    }
  }
}
```

## POST /api/v2/auth/login

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "email": "person@example.test",
    "password": "<redacted>"
  },
  "result": {
    "data": {
      "accessToken": "<redacted>",
      "refreshToken": "<redacted>",
      "expiresIn": 1800,
      "user": {
        "id": "4a7f4038-d753-40c7-b136-a902c19a8a8b",
        "displayName": "Alice",
        "bio": "",
        "avatarId": "14953e67-1ae3-4aff-9866-ff900e030d29",
        "avatarUrl": "/api/v2/media/14953e67-1ae3-4aff-9866-ff900e030d29/content",
        "createdAt": "2026-12-18T02:58:54.469Z"
      }
    },
    "meta": {
      "requestId": "3185ba7d-dc56-4199-b0f2-66243d0e8f7e"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "body": {
    "phoneNumber": "+15550101001",
    "code": "<code>"
  },
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "213cdb9a-15d8-4b5e-837c-a578eb7b67f4"
    }
  }
}
```

## POST /api/v2/auth/logout

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "loggedOut": true
    },
    "meta": {
      "requestId": "0b755032-dfae-4536-bbd0-301e639008d4"
    }
  }
}
```

## POST /api/v2/auth/phone/send-code

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "phoneNumber": "+15550101001"
  },
  "result": {
    "data": {
      "testMode": true,
      "code": "<code>",
      "expiresIn": 300
    },
    "meta": {
      "requestId": "825e760c-b402-4acd-9c41-e3706e6b46ce"
    }
  }
}
```

## POST /api/v2/auth/refresh

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "refreshToken": "<redacted>"
  },
  "result": {
    "data": {
      "accessToken": "<redacted>",
      "refreshToken": "<redacted>",
      "expiresIn": 1800
    },
    "meta": {
      "requestId": "076e6dbc-9cd3-4312-98f4-efd0ec799b80"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "body": {
    "refreshToken": "<redacted>"
  },
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "7711a14b-2678-4fb2-9f0e-71000c65577f"
    }
  }
}
```

## POST /api/v2/auth/register

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "phoneNumber": "+15550101001",
    "password": "<redacted>"
  },
  "result": {
    "data": {
      "accessToken": "<redacted>",
      "refreshToken": "<redacted>",
      "expiresIn": 1800,
      "user": {
        "id": "82c9797a-c8fe-469c-bb90-02701b064a88",
        "displayName": "新用户",
        "bio": "",
        "avatarId": null,
        "avatarUrl": null,
        "createdAt": "2026-12-18T02:58:54.627Z"
      }
    },
    "meta": {
      "requestId": "bcb46e1e-cdf7-41c4-8e93-852bb8ef301c"
    }
  }
}
```

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {
    "email": "person@example.test",
    "displayName": "Test",
    "password": "<redacted>"
  },
  "result": {
    "error": {
      "code": "CONFLICT",
      "message": "数据重复或仍被引用"
    },
    "meta": {
      "requestId": "165af484-b8ea-4dc4-bc5c-0e5fb1242a78"
    }
  }
}
```

## GET /api/v2/bootstrap

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "publicId": "console-Hu_vT7-E7f",
      "name": "Demo",
      "locale": "en",
      "revision": 2,
      "features": [
        "bottles"
      ],
      "rules": {
        "bottles": "off",
        "direct": "friends",
        "profile": "self"
      },
      "loginMethods": [
        "email"
      ],
      "registration": true,
      "user": null
    },
    "meta": {
      "requestId": "6a0f73fa-a73f-4a65-bbda-55805440c0b2"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "result": {
    "error": {
      "code": "APP_CREDENTIALS_REQUIRED",
      "message": "缺少应用凭证"
    },
    "meta": {
      "requestId": "0f64106b-7085-4727-812f-db74de7d25b2"
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "result": {
    "error": {
      "code": "INVALID_APP",
      "message": "应用凭证无效"
    },
    "meta": {
      "requestId": "c07840f3-3290-440d-94dd-03403b30d00c"
    }
  }
}
```

## POST /api/v2/bottles

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "text": "你好",
    "requestId": "<sample>"
  },
  "result": {
    "data": {
      "conversationId": null,
      "id": "bff8eaff-5b3e-40f1-9bc0-b5152ffc5585",
      "authorId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "pickerId": null,
      "text": "你好",
      "createdAt": "2026-12-18T02:58:55.647Z",
      "pickedAt": null,
      "lastReadAt": null
    },
    "meta": {}
  }
}
```

## POST /api/v2/bottles/pick

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "requestId": "<sample>"
  },
  "result": {
    "data": {
      "conversationId": "ccd7d638-2df1-413b-8c87-c38ab23a3eb9",
      "id": "bff8eaff-5b3e-40f1-9bc0-b5152ffc5585",
      "authorId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "pickerId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "text": "你好",
      "createdAt": "2026-12-18T02:58:55.647Z",
      "pickedAt": "2026-12-18T02:58:55.653Z",
      "lastReadAt": null
    },
    "meta": {}
  }
}
```

## GET /api/v2/budgets

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {}
  }
}
```

## POST /api/v2/calls

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "calleeId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
    "requestId": "d81282d7-12b3-4c0d-acdc-1a057ce5a8b0"
  },
  "result": {
    "data": {
      "id": "3cbb9e2a-e6f4-4318-90d6-23f42ee692f1",
      "callerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "calleeId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "status": "ringing",
      "createdAt": "2026-12-18T02:58:55.710Z",
      "acceptedAt": null,
      "endedAt": null,
      "ringExpiresAt": "2026-12-18T02:59:55.710Z"
    },
    "meta": {}
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {
    "calleeId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
    "requestId": "21ab8e6b-b023-4d3d-9c88-4c80c89b1232"
  },
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "仅限互相关注的好友",
      "details": []
    },
    "meta": {
      "requestId": "6ec48095-5331-4987-bb70-bad9e25e6eac"
    }
  }
}
```

## GET /api/v2/calls/:id

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "id": "3cbb9e2a-e6f4-4318-90d6-23f42ee692f1",
      "callerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "calleeId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "status": "cancelled",
      "createdAt": "2026-12-18T02:58:55.710Z",
      "acceptedAt": null,
      "endedAt": "2026-12-18T02:58:55.714Z",
      "ringExpiresAt": null
    },
    "meta": {}
  }
}
```

## POST /api/v2/calls/:id/accept

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "CALL_STATE_CONFLICT",
      "message": "通话已经结束",
      "details": []
    },
    "meta": {
      "requestId": "8e2e71ab-5d32-46a5-bc5c-3e4dfb031d30"
    }
  }
}
```

## POST /api/v2/calls/:id/cancel

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "3cbb9e2a-e6f4-4318-90d6-23f42ee692f1",
      "callerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "calleeId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "status": "cancelled",
      "createdAt": "2026-12-18T02:58:55.710Z",
      "acceptedAt": null,
      "endedAt": "2026-12-18T02:58:55.714Z",
      "ringExpiresAt": null
    },
    "meta": {}
  }
}
```

## POST /api/v2/calls/:id/token

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "CALL_STATE_CONFLICT",
      "message": "通话已经结束",
      "details": []
    },
    "meta": {
      "requestId": "60db1226-8d8e-40c8-8924-9e4d2cca6803"
    }
  }
}
```

## GET /api/v2/calls/availability/:userId

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "available": false
    },
    "meta": {}
  }
}
```

## POST /api/v2/calls/heartbeat

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "enabled": true,
      "call": null
    },
    "meta": {}
  }
}
```

## GET /api/v2/contents

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

## POST /api/v2/contents

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "kind": "video",
    "body": "hidden",
    "isPaid": true,
    "price": 5
  },
  "result": {
    "data": {
      "id": "1f9a17ad-af52-4f14-a1e0-5d2733c40378",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "authorId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "kind": "video",
      "title": null,
      "summary": null,
      "body": "hidden",
      "bodyJson": null,
      "coverUrl": null,
      "locationName": null,
      "visibility": "public",
      "status": "published",
      "isPaid": true,
      "price": "5",
      "currency": "COIN",
      "tags": [],
      "likeCount": 0,
      "commentCount": 0,
      "viewCount": 0,
      "bookmarkCount": 0,
      "voteCount": 0,
      "contentType": null,
      "schemaVersion": 1,
      "attributes": {},
      "publishedAt": "2026-12-18T02:58:55.507Z",
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.507Z",
      "updatedAt": "2026-12-18T02:58:55.507Z"
    },
    "meta": {}
  }
}
```

## GET /api/v2/contents/:id

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "id": "1f9a17ad-af52-4f14-a1e0-5d2733c40378",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "authorId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "kind": "video",
      "title": null,
      "summary": null,
      "body": "hidden",
      "bodyJson": null,
      "coverUrl": null,
      "locationName": null,
      "visibility": "public",
      "status": "published",
      "isPaid": true,
      "price": "5",
      "currency": "COIN",
      "tags": [],
      "likeCount": 0,
      "commentCount": 0,
      "viewCount": 0,
      "bookmarkCount": 0,
      "voteCount": 0,
      "contentType": null,
      "schemaVersion": 1,
      "attributes": {},
      "publishedAt": "2026-12-18T02:58:55.507Z",
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.507Z",
      "updatedAt": "2026-12-18T02:58:55.507Z",
      "author": {
        "id": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
        "displayName": "Bella",
        "avatarUrl": null
      },
      "comments": [],
      "media": [],
      "viewerState": {
        "liked": false,
        "voted": false,
        "bookmarked": false,
        "unlocked": true
      }
    },
    "meta": {}
  }
}
```

## POST /api/v2/conversations

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "userId": "97af9dac-1649-49a9-a821-c4f9c0dc217e"
  },
  "result": {
    "data": {
      "id": "b0de0819-7403-4b59-881a-3a72b69ed4ae",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": "direct:93ff73a7-03b4-4d68-8d8b-cf15f8472faa:97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "type": "direct",
      "title": null,
      "lastMessageAt": null,
      "attributes": {},
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:54.798Z",
      "updatedAt": "2026-12-18T02:58:54.798Z",
      "members": [
        {
          "id": "6a77796b-d066-4103-a864-c57d3b2e914c",
          "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
          "conversationId": "b0de0819-7403-4b59-881a-3a72b69ed4ae",
          "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "lastReadAt": null,
          "joinedAt": "2026-12-18T02:58:54.799Z",
          "user": {
            "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
            "externalId": null,
            "displayName": "Andy",
            "avatarUrl": null,
            "bio": "",
            "status": "active",
            "locale": null,
            "attributes": {
              "interests": []
            },
            "createdAt": "2026-12-18T02:58:54.453Z",
            "updatedAt": "2026-12-18T02:58:54.481Z"
          }
        }
      ]
    },
    "meta": {
      "created": true
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {
    "userId": "97af9dac-1649-49a9-a821-c4f9c0dc217e"
  },
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "仅限互相关注的好友",
      "details": []
    },
    "meta": {
      "requestId": "e1306584-4ba9-4155-9279-f3061e592c0f"
    }
  }
}
```

## GET /api/v2/conversations/:id/messages

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "a704d8db-69bd-4a62-9f2e-4b0bfd74d6ba",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "externalId": "<sample>",
        "conversationId": "b0de0819-7403-4b59-881a-3a72b69ed4ae",
        "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "body": "你好",
        "sentAt": "2026-12-18T02:58:54.809Z",
        "attributes": {},
        "deletedAt": null
      }
    ],
    "meta": {
      "hasMore": false,
      "nextAfter": "2026-12-18T02:58:54.809Z",
      "nextAfterCursor": "<sample>",
      "nextBefore": "<sample>"
    }
  }
}
```

## POST /api/v2/conversations/:id/messages

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "body": "你好",
    "externalId": "<sample>"
  },
  "result": {
    "data": {
      "id": "a704d8db-69bd-4a62-9f2e-4b0bfd74d6ba",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": "<sample>",
      "conversationId": "b0de0819-7403-4b59-881a-3a72b69ed4ae",
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "body": "你好",
      "sentAt": "2026-12-18T02:58:54.809Z",
      "attributes": {},
      "deletedAt": null,
      "sender": {
        "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "externalId": null,
        "displayName": "Andy",
        "avatarUrl": null,
        "bio": "",
        "status": "active",
        "locale": null,
        "attributes": {
          "interests": []
        },
        "createdAt": "2026-12-18T02:58:54.453Z",
        "updatedAt": "2026-12-18T02:58:54.481Z"
      }
    },
    "meta": {
      "created": false
    }
  }
}
```

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "body": "静音消息",
    "externalId": "<sample>"
  },
  "result": {
    "data": {
      "id": "dcc133cc-8dfa-4aa8-bccc-9cede86134f3",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": "<sample>",
      "conversationId": "b0de0819-7403-4b59-881a-3a72b69ed4ae",
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "body": "静音消息",
      "sentAt": "2026-12-18T02:58:55.220Z",
      "attributes": {},
      "deletedAt": null,
      "sender": {
        "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "externalId": null,
        "displayName": "Andy",
        "avatarUrl": null,
        "bio": "",
        "status": "active",
        "locale": null,
        "attributes": {
          "interests": []
        },
        "createdAt": "2026-12-18T02:58:54.453Z",
        "updatedAt": "2026-12-18T02:58:54.481Z"
      }
    },
    "meta": {
      "created": true
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {
    "body": "x",
    "externalId": "<sample>"
  },
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "存在拉黑关系，无法执行此操作",
      "details": []
    },
    "meta": {
      "requestId": "b4beca72-ef68-4c5b-97ca-cc3ea384c69b"
    }
  }
}
```

## GET /api/v2/discover

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

## GET /api/v2/expenses

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

## POST /api/v2/expenses

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "category": "food",
    "amount": 12,
    "currency": "USD"
  },
  "result": {
    "data": {
      "id": "f2b2acf9-ed29-4d9f-9236-c612ee56cab3",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "budgetId": null,
      "category": "food",
      "amount": "12",
      "currency": "USD",
      "convertedAmount": null,
      "convertedCurrency": null,
      "exchangeRate": null,
      "locationName": null,
      "note": null,
      "receiptMediaId": null,
      "occurredAt": "2026-12-18T02:58:55.635Z",
      "attributes": {},
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.636Z",
      "updatedAt": "2026-12-18T02:58:55.636Z"
    },
    "meta": {}
  }
}
```

## GET /api/v2/expenses/summary

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "_sum": {
          "amount": "12"
        },
        "_count": 1,
        "category": "food",
        "currency": "USD"
      }
    ],
    "meta": {}
  }
}
```

## GET /api/v2/features/:key

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "key": "profile",
      "value": "self",
      "revision": 3
    },
    "meta": {
      "requestId": "9694493e-5c0d-434c-9002-aa0d74fcafdd"
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "result": {
    "error": {
      "code": "FEATURE_DISABLED",
      "message": "功能未开启"
    },
    "meta": {
      "requestId": "a6e4c5e0-86c8-4842-af4d-54f24d9abb60"
    }
  }
}
```

## POST /api/v2/feedback

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "content": "反馈"
  },
  "result": {
    "data": {
      "id": "c2b6e2be-fb1f-4905-b84d-9fe1177c8d5c",
      "status": "pending"
    },
    "meta": {
      "requestId": "1bcc4aca-2790-4b41-b95d-f1fa03fc9874"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "body": {
    "content": "anonymous"
  },
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "97e0884c-5c72-4539-8b4e-9261de72de77"
    }
  }
}
```

## GET /api/v2/groups

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "功能未开启"
    },
    "meta": {
      "requestId": "2f55c759-1e53-4f2f-9507-a0559059c1ca"
    }
  }
}
```

## POST /api/v2/groups

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "name": "出行",
    "memberIds": [
      "97af9dac-1649-49a9-a821-c4f9c0dc217e"
    ],
    "requestId": "<sample>"
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "groupId": "24166399-533d-4abc-8c2c-919c116ec171",
      "conversationId": "24166399-533d-4abc-8c2c-919c116ec171",
      "type": "group",
      "name": "出行",
      "color": "#ac95e8",
      "avatar": null,
      "creatorId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "memberIds": [
        "93ff73a7-03b4-4d68-8d8b-cf15f8472faa"
      ],
      "members": [
        {
          "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "name": "Andy",
          "avatar": null,
          "joinedAt": "2026-12-18T02:58:54.829Z"
        }
      ],
      "createdAt": "2026-12-18T02:58:54.829Z",
      "updatedAt": "2026-12-18T02:58:54.829Z",
      "charged": 0,
      "idempotent": false
    },
    "meta": {}
  }
}
```

## POST /api/v2/groups/:id/leave

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "left": true
    },
    "meta": {}
  }
}
```

## GET /api/v2/groups/:id/messages

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "list": [
        {
          "messageId": "a2477a45-18d9-4717-b554-4dca039603db",
          "conversationId": "24166399-533d-4abc-8c2c-919c116ec171",
          "seq": 1,
          "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "senderName": "Andy",
          "type": "text",
          "text": "周日见",
          "createdAt": "2026-12-18T02:58:54.839Z",
          "unavailable": false
        }
      ],
      "page": 1,
      "pageSize": 20,
      "total": 1,
      "totalPages": 1,
      "hasMore": false
    },
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 1,
      "totalPages": 1
    }
  }
}
```

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "群组不可用",
      "details": []
    },
    "meta": {
      "requestId": "e319b6cf-37c8-4044-88c3-920f3b811e48"
    }
  }
}
```

## POST /api/v2/groups/:id/messages

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "text": "周日见",
    "externalId": "<sample>"
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "messageId": "a2477a45-18d9-4717-b554-4dca039603db",
      "conversationId": "24166399-533d-4abc-8c2c-919c116ec171",
      "seq": 1,
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "senderName": "Andy",
      "type": "text",
      "text": "周日见",
      "createdAt": "2026-12-18T02:58:54.839Z",
      "unavailable": false
    },
    "meta": {}
  }
}
```

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "text": "周日见",
    "externalId": "<sample>"
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "messageId": "a2477a45-18d9-4717-b554-4dca039603db",
      "conversationId": "24166399-533d-4abc-8c2c-919c116ec171",
      "seq": 1,
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "senderName": "Andy",
      "type": "text",
      "text": "周日见",
      "createdAt": "2026-12-18T02:58:54.839Z",
      "unavailable": false
    },
    "meta": {}
  }
}
```

## GET /api/v2/leaderboards

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {}
  }
}
```

## GET /api/v2/leaderboards/:key/entries

**HTTP 200**

```json
{
  "status": 200,
  "query": {
    "page": 1,
    "pageSize": 50
  },
  "result": {
    "data": {
      "leaderboardKey": "runner",
      "source": "score",
      "items": [
        {
          "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "displayName": "Andy",
          "avatarUrl": null,
          "score": 20,
          "rank": 1
        }
      ],
      "total": 1,
      "myValue": 20
    },
    "meta": {
      "page": 1,
      "pageSize": 50,
      "total": 1,
      "totalPages": 1
    }
  }
}
```

## GET /api/v2/legal-documents

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "locale": "zh-CN",
      "revision": 1,
      "userAgreement": "条款",
      "privacyPolicy": "隐私",
      "createdAt": "2026-12-18T02:58:54.706Z",
      "needsAcceptance": false
    },
    "meta": {
      "requestId": "e69b8073-1031-47d2-a2b0-6a47c12b6ce8"
    }
  }
}
```

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "该语言尚未发布协议"
    },
    "meta": {
      "requestId": "b020319e-c140-4a73-8c9a-c8e2575137c1"
    }
  }
}
```

## POST /api/v2/legal-documents/accept

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "revision": 1
  },
  "result": {
    "data": {
      "accepted": true
    },
    "meta": {
      "requestId": "27830c79-07f5-4ee7-b867-4fd95372b52c"
    }
  }
}
```

## POST /api/v2/lists

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "title": "周末",
    "placeIds": [
      "6d455926-e7f6-414a-8de4-b904c2a34414"
    ],
    "visibility": "private",
    "requestId": "<sample>",
    "expectedPrice": 80
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "listId": "a590f073-5436-46c0-9378-4b771523e67e",
      "title": "周末",
      "description": "",
      "visibility": "private",
      "ownerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "ownerName": "Andy",
      "createdAt": "2026-12-18T02:58:54.895Z",
      "updatedAt": "2026-12-18T02:58:54.895Z",
      "automaticCover": true,
      "cover": "",
      "placeIds": [
        "6d455926-e7f6-414a-8de4-b904c2a34414"
      ],
      "placeCount": 1,
      "collaboratorIds": [],
      "pendingInviteIds": [],
      "charged": 80,
      "idempotent": false
    },
    "meta": {}
  }
}
```

**HTTP 400**

```json
{
  "status": 400,
  "query": {},
  "body": {
    "title": "周末",
    "placeIds": [
      "6d455926-e7f6-414a-8de4-b904c2a34414"
    ],
    "visibility": "private",
    "requestId": "<sample>",
    "expectedPrice": 80
  },
  "result": {
    "error": {
      "code": "INSUFFICIENT_BALANCE",
      "message": "余额不足",
      "details": []
    },
    "meta": {
      "requestId": "c4125cdc-32c6-4a7a-bfe0-e2eb9ad66141"
    }
  }
}
```

## GET /api/v2/lists/:id

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "清单不可用",
      "details": []
    },
    "meta": {
      "requestId": "bc000da5-6ece-4a7f-ba13-e06089d2d6b4"
    }
  }
}
```

## POST /api/v2/lists/:id

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "invite": [
      "97af9dac-1649-49a9-a821-c4f9c0dc217e"
    ]
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "listId": "393a05f1-c0cd-4ba0-a659-6e29d846ee1d",
      "title": "周末",
      "description": "",
      "visibility": "private",
      "ownerId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "ownerName": "Andy",
      "createdAt": "2026-12-18T02:58:54.617Z",
      "updatedAt": "2026-12-18T02:58:54.736Z",
      "automaticCover": true,
      "cover": "",
      "placeIds": [
        "6d455926-e7f6-414a-8de4-b904c2a34414"
      ],
      "placeCount": 1,
      "collaboratorIds": [],
      "pendingInviteIds": [
        "97af9dac-1649-49a9-a821-c4f9c0dc217e"
      ]
    },
    "meta": {}
  }
}
```

## POST /api/v2/lists/:id/invitation

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "accepted": false
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "accepted": false
    },
    "meta": {}
  }
}
```

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "body": {
    "accepted": true
  },
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "邀请不可用",
      "details": []
    },
    "meta": {
      "requestId": "626fa3df-d8c4-4e9f-939a-4e633fed96d3"
    }
  }
}
```

## DELETE /api/v2/media/:id

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "媒体不存在"
    },
    "meta": {
      "requestId": "ebbb7d15-e62b-44b8-90af-17bfc4fe5f52"
    }
  }
}
```

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "result": {
    "error": {
      "code": "CONFLICT",
      "message": "媒体仍被头像引用"
    },
    "meta": {
      "requestId": "1b91c11c-baaf-4a2d-b9ab-e70fc0d6069c"
    }
  }
}
```

## GET /api/v2/media/:id

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "媒体不存在"
    },
    "meta": {
      "requestId": "d545b1df-da96-41f5-951b-5e608b82eb36"
    }
  }
}
```

## GET /api/v2/media/:id/content

**HTTP 206**

```json
{
  "status": 206,
  "query": {},
  "result": "<binary>"
}
```

**HTTP 416**

```json
{
  "status": 416,
  "query": {},
  "result": "<binary>"
}
```

## POST /api/v2/media/upload

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "file": "<binary>"
  },
  "result": {
    "data": {
      "publicUrl": "/api/v2/media/f3e1a5d8-6c08-47cb-aa85-185f59d345dc/content",
      "id": "f3e1a5d8-6c08-47cb-aa85-185f59d345dc",
      "mime": "image/png",
      "size": 68,
      "shared": false,
      "createdAt": "2026-12-18T02:58:54.763Z"
    },
    "meta": {
      "requestId": "85d63f50-7fd5-4e0e-b66d-9791c91168d8"
    }
  }
}
```

**HTTP 415**

```json
{
  "status": 415,
  "query": {},
  "body": {
    "file": "<binary>"
  },
  "result": {
    "error": {
      "code": "UNSUPPORTED_MEDIA",
      "message": "文件格式不支持或音视频上传未开启"
    },
    "meta": {
      "requestId": "3cc62528-417d-478a-be49-4dcc035b7345"
    }
  }
}
```

## POST /api/v2/mine-party/host-room

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "3d156596-1138-4c53-833e-e15722723c37",
      "name": "Andy's Mine Party"
    },
    "meta": {}
  }
}
```

## POST /api/v2/notes

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "placeId": "6d455926-e7f6-414a-8de4-b904c2a34414",
    "status": "Visited",
    "text": "今天去了公园"
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "noteId": "61d737af-0439-4207-8eb3-0e4a245df180",
      "placeId": "6d455926-e7f6-414a-8de4-b904c2a34414",
      "placeName": "公园",
      "author": {
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "name": "Andy",
        "avatar": null
      },
      "audience": "own",
      "status": "Visited",
      "rating": null,
      "text": "今天去了公园",
      "media": [],
      "images": [],
      "createdAt": "2026-12-18T02:58:54.600Z",
      "likeCount": 0,
      "commentCount": 0,
      "liked": false
    },
    "meta": {}
  }
}
```

## POST /api/v2/notes/:id/comments

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "text": "关闭通知后仍可评论"
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "commentId": "0540df9a-b56f-4163-bf5c-2ac550b8ba7c",
      "target": "notes",
      "targetId": "61d737af-0439-4207-8eb3-0e4a245df180",
      "author": {
        "userId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
        "name": "Bella",
        "avatar": null
      },
      "text": "关闭通知后仍可评论",
      "createdAt": "2026-12-18T02:58:55.152Z"
    },
    "meta": {}
  }
}
```

## POST /api/v2/notes/:id/like

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "liked": true
  },
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "liked": true,
      "likeCount": 1
    },
    "meta": {}
  }
}
```

## GET /api/v2/notifications

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "c18c20f6-c34c-4b92-a7dc-59fae4be9dc7",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "type": "note_comment",
        "title": "New comment",
        "body": "Someone commented on your note.",
        "targetType": "note",
        "targetId": "61d737af-0439-4207-8eb3-0e4a245df180",
        "data": {
          "commentId": "8374be3b-94ad-4c95-8258-7e32e03c4e04"
        },
        "dismissedAt": null,
        "readAt": null,
        "createdAt": "2026-12-18T02:58:54.719Z",
        "actor": {
          "id": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
          "displayName": "Bella",
          "avatarUrl": null
        },
        "status": null,
        "destination": {
          "type": "note",
          "id": "61d737af-0439-4207-8eb3-0e4a245df180"
        },
        "display": {
          "title": "New comment",
          "body": "Bella commented on your note."
        }
      }
    ],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 5,
      "totalPages": 1
    }
  }
}
```

## POST /api/v2/notifications/:id/read

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "read": true
    },
    "meta": {}
  }
}
```

## POST /api/v2/notifications/batch

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "action": "delete",
    "ids": [
      "313a7c93-cf72-4424-bcd2-6d6196c05212"
    ]
  },
  "result": {
    "data": {
      "changed": 1
    },
    "meta": {}
  }
}
```

**HTTP 400**

```json
{
  "status": 400,
  "query": {},
  "body": {
    "action": "delete",
    "ids": []
  },
  "result": {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "请指定 1 到 200 条通知",
      "details": []
    },
    "meta": {
      "requestId": "c9c90433-b446-4677-9568-e57c2a0c0730"
    }
  }
}
```

## POST /api/v2/notifications/read-all

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "success": true
    },
    "meta": {}
  }
}
```

## POST /api/v2/onboarding/complete

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "revision": 1,
    "interestIds": [
      "旅行"
    ],
    "displayName": "新名字"
  },
  "result": {
    "data": {
      "revision": 2,
      "draft": {
        "gender": "X",
        "interestIds": [
          "旅行"
        ],
        "displayName": "新名字"
      },
      "completedAt": "2026-12-18T02:58:54.698Z"
    },
    "meta": {
      "requestId": "b019c602-a175-4697-9f97-fdace8c0978a"
    }
  }
}
```

**HTTP 422**

```json
{
  "status": 422,
  "query": {},
  "body": {
    "revision": 1
  },
  "result": {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "请完成必填引导项"
    },
    "meta": {
      "requestId": "dd7bb304-4e65-45cf-b45d-69cc5afa9ac2"
    }
  }
}
```

## POST /api/v2/onboarding/draft

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "revision": 0,
    "gender": "X"
  },
  "result": {
    "data": {
      "revision": 1,
      "draft": {
        "gender": "X",
        "interestIds": []
      },
      "completedAt": null
    },
    "meta": {
      "requestId": "7b532932-11b0-403d-8c09-11c81e89bdfe"
    }
  }
}
```

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {
    "revision": 0
  },
  "result": {
    "error": {
      "code": "CONFLICT",
      "message": "草稿已更新"
    },
    "meta": {
      "requestId": "e927fb4d-3505-4a6f-acac-d3cf68378538"
    }
  }
}
```

## GET /api/v2/places

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "list": [
        {
          "placeId": "6d455926-e7f6-414a-8de4-b904c2a34414",
          "name": "公园",
          "city": null,
          "category": null,
          "address": null,
          "area": null,
          "lat": 31,
          "lng": 121,
          "distanceMiles": null,
          "hours": null,
          "description": null,
          "rating": 0,
          "images": [],
          "asset": "",
          "communityAsset": "",
          "createdAt": "2026-12-18T02:58:54.587Z"
        }
      ],
      "page": 1,
      "pageSize": 4,
      "total": 1,
      "totalPages": 1,
      "hasMore": false
    },
    "meta": {
      "page": 1,
      "pageSize": 4,
      "total": 1,
      "totalPages": 1
    }
  }
}
```

## POST /api/v2/places/reset

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {
    "token": "<redacted>",
    "confirm": true
  },
  "result": {
    "error": {
      "code": "RESET_CHANGED",
      "message": "数据已变更，请重新预览",
      "details": []
    },
    "meta": {
      "requestId": "43258cc4-49c3-400f-8bbc-e86d6612264b"
    }
  }
}
```

## GET /api/v2/places/reset/preview

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "code": 0,
    "message": "ok",
    "data": {
      "token": "<redacted>",
      "paidLists": true,
      "saved": 0,
      "visited": 1,
      "notes": 1,
      "lists": 0,
      "restoreVisited": [],
      "restoreLists": []
    },
    "meta": {}
  }
}
```

## POST /api/v2/pool-master/host-room

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "6a10f06a-c1de-43b6-9d14-e889da13bf18"
    },
    "meta": {}
  }
}
```

## POST /api/v2/pool-master/matches/:id/result

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "winnerId": "97af9dac-1649-49a9-a821-c4f9c0dc217e"
  },
  "result": {
    "data": {
      "matchId": "5bbfc78e-5c82-4fdb-9457-d4131e92436e",
      "winnerId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "delta": 100,
      "points": 100,
      "saved": true
    },
    "meta": {}
  }
}
```

## POST /api/v2/pool-master/rooms/:id/matches

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "requestId": "853d7914-7181-4fa6-a29b-03c7f2a79412",
    "mode": "play"
  },
  "result": {
    "data": {
      "id": "5bbfc78e-5c82-4fdb-9457-d4131e92436e",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "requestId": "853d7914-7181-4fa6-a29b-03c7f2a79412",
      "roomId": "6a10f06a-c1de-43b6-9d14-e889da13bf18",
      "reporterId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "hostId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "challengerId": "<redacted>",
      "mode": "play",
      "winnerId": null,
      "points": 0,
      "createdAt": "2026-12-18T02:58:55.759Z",
      "settledAt": null,
      "players": [
        {
          "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
          "displayName": "Andy",
          "avatarUrl": null
        }
      ]
    },
    "meta": {}
  }
}
```

## POST /api/v2/push/devices/register

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "deviceToken": "<redacted>",
    "deviceId": "ios",
    "environment": "sandbox",
    "platform": "ios",
    "provider": "apns",
    "permissionStatus": "authorized"
  },
  "result": {
    "data": {
      "id": "dd168c58-0cf1-419c-9010-e711043bdcb8",
      "enabled": true
    },
    "meta": {}
  }
}
```

## GET /api/v2/push/preferences

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "enabled": true,
      "preview": false,
      "events": [
        "message.created"
      ],
      "muted": []
    },
    "meta": {}
  }
}
```

## PUT /api/v2/push/preferences

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "enabled": true,
    "preview": false,
    "events": [
      "message.created"
    ],
    "muted": [
      "b0de0819-7403-4b59-881a-3a72b69ed4ae"
    ]
  },
  "result": {
    "data": {
      "enabled": true,
      "preview": false,
      "events": [
        "message.created"
      ],
      "muted": [
        "b0de0819-7403-4b59-881a-3a72b69ed4ae"
      ]
    },
    "meta": {}
  }
}
```

## GET /api/v2/push/unread-count

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "direct": 0,
      "groups": 0,
      "notifications": 5,
      "total": 5
    },
    "meta": {}
  }
}
```

## POST /api/v2/realtime/ticket

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "deviceId": "test"
  },
  "result": {
    "data": {
      "ticket": "<redacted>",
      "expiresIn": 30,
      "path": "/api/v2/realtime",
      "channels": [
        "direct"
      ]
    },
    "meta": {}
  }
}
```

## GET /api/v2/realtime/unread

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "direct": 0,
      "groups": 0,
      "notifications": 4,
      "total": 4
    },
    "meta": {}
  }
}
```

## GET /api/v2/records

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "d65e18a6-91a2-4b10-a150-40da10a6ad65",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "externalId": null,
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "recordType": "journal",
        "title": "记录",
        "summary": null,
        "visibility": "private",
        "occurredAt": null,
        "schemaVersion": 1,
        "payload": {},
        "deletedAt": null,
        "createdAt": "2026-12-18T02:58:54.926Z",
        "updatedAt": "2026-12-18T02:58:54.926Z"
      }
    ],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 1,
      "totalPages": 1
    }
  }
}
```

## POST /api/v2/records

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "recordType": "journal",
    "title": "记录",
    "payload": {}
  },
  "result": {
    "data": {
      "id": "d65e18a6-91a2-4b10-a150-40da10a6ad65",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "recordType": "journal",
      "title": "记录",
      "summary": null,
      "visibility": "private",
      "occurredAt": null,
      "schemaVersion": 1,
      "payload": {},
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:54.926Z",
      "updatedAt": "2026-12-18T02:58:54.926Z"
    },
    "meta": {}
  }
}
```

**HTTP 400**

```json
{
  "status": 400,
  "query": {},
  "body": {
    "recordType": "journal",
    "payload": {}
  },
  "result": {
    "error": {
      "code": "ATTRIBUTE_SCHEMA_INVALID",
      "message": "扩展字段不符合当前 App Schema",
      "details": [
        {
          "instancePath": "",
          "schemaPath": "#/required",
          "keyword": "required",
          "params": {
            "missingProperty": "day"
          },
          "message": "must have required property 'day'"
        }
      ]
    },
    "meta": {
      "requestId": "53a03db3-db11-4245-ad99-a96a71defb78"
    }
  }
}
```

## GET /api/v2/referrals/me

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "inviteCode": "ANDY21B9EE",
      "inviteUrl": "/invite/ANDY21B9EE",
      "reward": "500",
      "currency": "COIN",
      "successfulInvites": 0,
      "totalReward": "0"
    },
    "meta": {}
  }
}
```

## GET /api/v2/reports

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "34871830-817e-44bc-a104-f5397aab1c64",
        "kind": "report",
        "reporterId": "52b15d90-18ff-48dd-ad12-e9c5e2d6e791",
        "targetType": "user",
        "targetId": "82c9797a-c8fe-469c-bb90-02701b064a88",
        "reason": "test",
        "detail": "",
        "status": "resolved",
        "result": "已核实",
        "createdAt": "2026-12-18T02:58:54.723Z",
        "updatedAt": "2026-12-18T02:58:54.727Z"
      }
    ],
    "meta": {
      "requestId": "bbfbd46d-82f7-47df-a664-5635785b1b51"
    }
  }
}
```

## POST /api/v2/reports

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "targetType": "user",
    "targetId": "82c9797a-c8fe-469c-bb90-02701b064a88",
    "reason": "test"
  },
  "result": {
    "data": {
      "id": "34871830-817e-44bc-a104-f5397aab1c64",
      "status": "pending"
    },
    "meta": {
      "requestId": "38503f37-5a81-44de-8d35-bdfae877acf5"
    }
  }
}
```

**HTTP 404**

```json
{
  "status": 404,
  "query": {},
  "body": {
    "targetType": "user",
    "targetId": "8b4d4557-e00e-4f4b-9dd1-4e49bc79c8e2",
    "reason": "test"
  },
  "result": {
    "error": {
      "code": "NOT_FOUND",
      "message": "举报对象不存在"
    },
    "meta": {
      "requestId": "917491d6-e007-44dd-afa3-6fd43d38e6a2"
    }
  }
}
```

## GET /api/v2/room-gifts

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "d235e1dd-6ddd-49e7-9013-e57bb377cd70",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "code": "gift",
        "type": "room_gift",
        "name": "礼物",
        "imageUrl": "/sample.png",
        "price": "1",
        "currency": "COIN",
        "durationSeconds": null,
        "active": true,
        "sortOrder": 0,
        "attributes": {},
        "deletedAt": null,
        "createdAt": "2026-12-18T02:58:55.684Z",
        "updatedAt": "2026-12-18T02:58:55.684Z"
      }
    ],
    "meta": {}
  }
}
```

## GET /api/v2/rooms

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

## POST /api/v2/rooms

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "name": "聊天",
    "scheduledAt": "2026-12-18T03:58:55.666Z",
    "isPaid": true,
    "price": 1
  },
  "result": {
    "data": {
      "id": "24867181-04a8-41da-a432-a93900fd7458",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "hostId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "discoverItemId": null,
      "name": "聊天",
      "topic": null,
      "tags": [],
      "description": null,
      "coverUrl": null,
      "audioMediaId": null,
      "audioUrl": null,
      "isPaid": true,
      "price": "1",
      "currency": "COIN",
      "scheduledAt": "2026-12-18T03:58:55.666Z",
      "sortOrder": null,
      "status": "active",
      "settings": {
        "guestUserIDs": []
      },
      "endedAt": null,
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.669Z",
      "updatedAt": "2026-12-18T02:58:55.669Z"
    },
    "meta": {}
  }
}
```

## POST /api/v2/rooms/:id/end

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "24867181-04a8-41da-a432-a93900fd7458",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "externalId": null,
      "hostId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "discoverItemId": null,
      "name": "聊天",
      "topic": null,
      "tags": [],
      "description": null,
      "coverUrl": null,
      "audioMediaId": null,
      "audioUrl": null,
      "isPaid": true,
      "price": "1",
      "currency": "COIN",
      "scheduledAt": "2026-12-18T02:58:54.676Z",
      "sortOrder": null,
      "status": "ended",
      "settings": {
        "guestUserIDs": []
      },
      "endedAt": "2026-12-18T02:58:55.730Z",
      "deletedAt": null,
      "createdAt": "2026-12-18T02:58:55.669Z",
      "updatedAt": "2026-12-18T02:58:55.731Z"
    },
    "meta": {}
  }
}
```

## POST /api/v2/rooms/:id/gifts

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "productId": "d235e1dd-6ddd-49e7-9013-e57bb377cd70",
    "requestId": "7d2832c2-5d2f-496c-a1e4-bf926e7a36c6",
    "expectedPrice": "1"
  },
  "result": {
    "data": {
      "order": {
        "id": "0d2da540-8011-434a-9477-0a3d049da167",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "productId": "d235e1dd-6ddd-49e7-9013-e57bb377cd70",
        "requestId": "7d2832c2-5d2f-496c-a1e4-bf926e7a36c6",
        "productName": "礼物",
        "productType": "room_gift",
        "imageUrl": "/sample.png",
        "amount": "1",
        "currency": "COIN",
        "durationSeconds": null,
        "createdAt": "2026-12-18T02:58:55.692Z"
      },
      "balance": "8",
      "idempotent": false
    },
    "meta": {}
  }
}
```

## PUT /api/v2/rooms/:id/membership

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "joined": true,
      "charged": false,
      "hasAccess": true
    },
    "meta": {}
  }
}
```

## GET /api/v2/rooms/:id/mine-party

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "roomId": "3d156596-1138-4c53-833e-e15722723c37",
      "roomName": "Andy's Mine Party",
      "hostId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "host": {
        "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "displayName": "Andy",
        "avatarUrl": null
      },
      "roundId": "f44b56ef-dc47-4073-ab94-0a75e900bf47",
      "mode": "manual",
      "phase": "idle",
      "seconds": 0,
      "selected": null,
      "status": "ready",
      "safeCount": 0,
      "tiles": [
        {
          "revealed": false,
          "flagged": false,
          "mine": false,
          "adjacent": 0
        }
      ],
      "flagCount": 0,
      "correctFlags": 0,
      "members": [],
      "pendingResult": null,
      "points": 2944,
      "prediction": null
    },
    "meta": {}
  }
}
```

## POST /api/v2/rooms/:id/mine-party/action

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "roundId": "f44b56ef-dc47-4073-ab94-0a75e900bf47",
    "action": "start"
  },
  "result": {
    "data": {
      "roomId": "3d156596-1138-4c53-833e-e15722723c37",
      "roomName": "Andy's Mine Party",
      "hostId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "host": {
        "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "displayName": "Andy",
        "avatarUrl": null
      },
      "roundId": "f44b56ef-dc47-4073-ab94-0a75e900bf47",
      "mode": "manual",
      "phase": "playing",
      "seconds": 0,
      "selected": null,
      "status": "ready",
      "safeCount": 0,
      "tiles": [
        {
          "revealed": false,
          "flagged": false,
          "mine": false,
          "adjacent": 0
        }
      ],
      "flagCount": 0,
      "correctFlags": 0,
      "members": [
        {
          "person": {
            "id": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
            "displayName": "Bella",
            "avatarUrl": null
          },
          "side": "lose",
          "role": "listener"
        }
      ],
      "pendingResult": null,
      "points": 2944,
      "prediction": null
    },
    "meta": {}
  }
}
```

## POST /api/v2/rooms/:id/mine-party/side

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "roundId": "f44b56ef-dc47-4073-ab94-0a75e900bf47",
    "side": "lose"
  },
  "result": {
    "data": {
      "roomId": "3d156596-1138-4c53-833e-e15722723c37",
      "roomName": "Andy's Mine Party",
      "hostId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "host": {
        "id": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "displayName": "Andy",
        "avatarUrl": null
      },
      "roundId": "f44b56ef-dc47-4073-ab94-0a75e900bf47",
      "mode": "manual",
      "phase": "idle",
      "seconds": 0,
      "selected": null,
      "status": "ready",
      "safeCount": 0,
      "tiles": [
        {
          "revealed": false,
          "flagged": false,
          "mine": false,
          "adjacent": 0
        }
      ],
      "flagCount": 0,
      "correctFlags": 0,
      "members": [
        {
          "person": {
            "id": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
            "displayName": "Bella",
            "avatarUrl": null
          },
          "side": "lose",
          "role": "listener"
        }
      ],
      "pendingResult": null,
      "points": 1560,
      "prediction": {
        "choice": "lose",
        "stake": 50,
        "settled": false,
        "delta": null
      }
    },
    "meta": {}
  }
}
```

## PUT /api/v2/rooms/:id/reservation

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "reserved": true,
      "reservation": {
        "id": "2dee2f42-c900-4ba8-b3cb-439e1d62cc6f",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "roomId": "24867181-04a8-41da-a432-a93900fd7458",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "status": "reserved",
        "reservedAt": "2026-12-18T02:58:55.675Z",
        "cancelledAt": null,
        "updatedAt": "2026-12-18T02:58:55.675Z"
      },
      "charged": true,
      "hasAccess": true
    },
    "meta": {}
  }
}
```

## POST /api/v2/shop/orders

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
    "requestId": "<sample>",
    "expectedPrice": "5"
  },
  "result": {
    "data": {
      "order": {
        "id": "7bf6a92c-96cd-41ed-844e-4835c31cc32c",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
        "requestId": "<sample>",
        "productName": "头像框",
        "productType": "avatar_frame",
        "imageUrl": "/sample.png",
        "amount": "5",
        "currency": "COIN",
        "durationSeconds": null,
        "createdAt": "2026-12-18T02:58:55.501Z"
      },
      "item": {
        "attributes": {},
        "id": "cc623860-36dc-46f9-89ce-665ef969c5dc",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
        "orderId": "7bf6a92c-96cd-41ed-844e-4835c31cc32c",
        "type": "avatar_frame",
        "name": "头像框",
        "imageUrl": "/sample.png",
        "acquiredAt": "2026-12-18T02:58:55.501Z",
        "expiresAt": null
      },
      "balance": "15",
      "currency": "COIN",
      "idempotent": true
    },
    "meta": {}
  }
}
```

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
    "requestId": "<sample>",
    "expectedPrice": "5"
  },
  "result": {
    "data": {
      "order": {
        "id": "7bf6a92c-96cd-41ed-844e-4835c31cc32c",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
        "requestId": "<sample>",
        "productName": "头像框",
        "productType": "avatar_frame",
        "imageUrl": "/sample.png",
        "amount": "5",
        "currency": "COIN",
        "durationSeconds": null,
        "createdAt": "2026-12-18T02:58:55.501Z"
      },
      "item": {
        "attributes": {},
        "id": "cc623860-36dc-46f9-89ce-665ef969c5dc",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "productId": "aad0f5e0-723a-4822-ac8e-fa7a9a9283c0",
        "orderId": "7bf6a92c-96cd-41ed-844e-4835c31cc32c",
        "type": "avatar_frame",
        "name": "头像框",
        "imageUrl": "/sample.png",
        "acquiredAt": "2026-12-18T02:58:55.501Z",
        "expiresAt": null
      },
      "balance": "15",
      "currency": "COIN",
      "idempotent": false
    },
    "meta": {}
  }
}
```

## GET /api/v2/shop/products

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "totalPages": 0,
      "serverTime": "2026-12-18T02:58:54.952Z"
    }
  }
}
```

## POST /api/v2/social/:id/requests

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "关注模式请通过互相关注成为好友"
    },
    "meta": {
      "requestId": "3ff727e1-dc4a-44db-85a2-bc8f52794f87"
    }
  }
}
```

## PUT /api/v2/users/:id/block

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "blocked": true
    },
    "meta": {}
  }
}
```

## DELETE /api/v2/users/:id/follow

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "following": false
    },
    "meta": {}
  }
}
```

## PUT /api/v2/users/:id/follow

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "following": true
    },
    "meta": {}
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "请先发送好友申请"
    },
    "meta": {
      "requestId": "41b06406-de30-4414-a803-08c6e7c00c87"
    }
  }
}
```

## POST /api/v2/users/:id/requests

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "036ee343-1a7b-463e-977e-83a92f2a9e56",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "recipientId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "status": "pending",
      "message": null,
      "createdAt": "2026-12-18T02:58:54.630Z",
      "updatedAt": "2026-12-18T02:58:54.630Z"
    },
    "meta": {
      "idempotent": false
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "关注模式请通过互相关注成为好友"
    },
    "meta": {
      "requestId": "26e23929-2ff0-4cd2-9b50-4f9039045626"
    }
  }
}
```

## DELETE /api/v2/users/me

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "confirm": true
  },
  "result": {
    "data": {
      "deleted": true
    },
    "meta": {
      "requestId": "a9ecad6a-ac7c-4415-a318-bcd2727f1519"
    }
  }
}
```

## GET /api/v2/users/me

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": {
      "id": "52b15d90-18ff-48dd-ad12-e9c5e2d6e791",
      "displayName": "新名字",
      "bio": "",
      "avatarId": null,
      "avatarUrl": null,
      "createdAt": "2026-12-18T02:58:54.456Z",
      "onboardingCompleted": true,
      "unreadBadges": false
    },
    "meta": {
      "requestId": "ad5c33bf-e0a8-463e-9419-d93b150c3bc6"
    }
  }
}
```

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "494c1396-f68c-4366-8af2-d0f642133f98"
    }
  }
}
```

## PATCH /api/v2/users/me

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "avatarId": "f3e1a5d8-6c08-47cb-aa85-185f59d345dc"
  },
  "result": {
    "data": {
      "id": "52b15d90-18ff-48dd-ad12-e9c5e2d6e791",
      "displayName": "新名字",
      "bio": "",
      "avatarId": "f3e1a5d8-6c08-47cb-aa85-185f59d345dc",
      "avatarUrl": "/api/v2/media/f3e1a5d8-6c08-47cb-aa85-185f59d345dc/content",
      "createdAt": "2026-12-18T02:58:54.456Z"
    },
    "meta": {
      "requestId": "57e5259a-7a6b-439e-a94e-5532b2ae12b9"
    }
  }
}
```

**HTTP 422**

```json
{
  "status": 422,
  "query": {},
  "body": {
    "unreadBadges": "false"
  },
  "result": {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "角标选项无效"
    },
    "meta": {
      "requestId": "4c607c82-7e57-4edd-8d5f-38c3f44e8b25"
    }
  }
}
```

## GET /api/v2/users/me/friends

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "847166db-d7f8-4bb6-9b6b-ccb8dd17082f",
        "externalId": null,
        "displayName": "Chris",
        "avatarUrl": null,
        "bio": "",
        "status": "active",
        "locale": null,
        "attributes": {
          "interests": []
        },
        "createdAt": "2026-12-18T02:58:54.570Z",
        "updatedAt": "2026-12-18T02:58:54.582Z"
      }
    ],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 2,
      "totalPages": 1
    }
  }
}
```

## PUT /api/v2/users/me/game-score

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "gameKey": "runner",
    "score": 20
  },
  "result": {
    "data": {
      "gameKey": "runner",
      "bestScore": 20
    },
    "meta": {}
  }
}
```

## POST /api/v2/users/me/requests/:id/accept

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "id": "036ee343-1a7b-463e-977e-83a92f2a9e56",
      "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
      "senderId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
      "recipientId": "97af9dac-1649-49a9-a821-c4f9c0dc217e",
      "status": "accepted",
      "message": null,
      "createdAt": "2026-12-18T02:58:54.630Z",
      "updatedAt": "2026-12-18T02:58:54.642Z"
    },
    "meta": {}
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {},
  "result": {
    "error": {
      "code": "FORBIDDEN",
      "message": "关注模式请通过互相关注成为好友"
    },
    "meta": {
      "requestId": "fb0058cf-3235-488a-b675-cc48233eb396"
    }
  }
}
```

## GET /api/v2/wallet

**HTTP 401**

```json
{
  "status": 401,
  "query": {},
  "result": {
    "error": {
      "code": "UNAUTHORIZED",
      "message": "凭证无效或会话已过期"
    },
    "meta": {
      "requestId": "821dbd3b-03b0-4765-bea7-3e01f87a0109"
    }
  }
}
```

## POST /api/v2/wallet/apple/purchases

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {
    "transactionId": "100003",
    "productId": "coins100",
    "signedTransaction": "<redacted>"
  },
  "result": {
    "data": {
      "wallet": {
        "id": "70f66d9d-2d71-4cae-a087-413d28305024",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "currency": "COIN",
        "balance": "608",
        "createdAt": "2026-12-18T02:58:54.877Z",
        "updatedAt": "2026-12-18T02:58:56.029Z"
      },
      "purchase": {
        "id": "e7f57ab1-7392-4ede-bf93-35de7f160bc7",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "transactionId": "100003",
        "productId": "coins100",
        "status": "completed",
        "receipt": null,
        "amountGranted": "100",
        "metadata": {
          "bundleId": "test.local",
          "environment": "Sandbox",
          "purchasedAt": "",
          "receiptHash": "<redacted>",
          "validationMode": "apple_signed_transaction",
          "productSnapshot": {
            "name": "100 金币",
            "price": "1",
            "productId": "coins100",
            "grantCurrency": "COIN",
            "priceCurrency": "USD"
          },
          "originalTransactionId": "100003"
        },
        "createdAt": "2026-12-18T02:58:56.029Z"
      },
      "transactionId": "100003",
      "productId": "coins100",
      "idempotent": true
    },
    "meta": {}
  }
}
```

**HTTP 201**

```json
{
  "status": 201,
  "query": {},
  "body": {
    "transactionId": "100003",
    "productId": "coins100",
    "signedTransaction": "<redacted>"
  },
  "result": {
    "data": {
      "wallet": {
        "id": "70f66d9d-2d71-4cae-a087-413d28305024",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "currency": "COIN",
        "balance": "608",
        "createdAt": "2026-12-18T02:58:54.877Z",
        "updatedAt": "2026-12-18T02:58:56.029Z"
      },
      "purchase": {
        "id": "e7f57ab1-7392-4ede-bf93-35de7f160bc7",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "transactionId": "100003",
        "productId": "coins100",
        "status": "completed",
        "receipt": null,
        "amountGranted": "100",
        "metadata": {
          "bundleId": "test.local",
          "environment": "Sandbox",
          "purchasedAt": "",
          "receiptHash": "<redacted>",
          "validationMode": "apple_signed_transaction",
          "productSnapshot": {
            "name": "100 金币",
            "price": "1",
            "productId": "coins100",
            "grantCurrency": "COIN",
            "priceCurrency": "USD"
          },
          "originalTransactionId": "100003"
        },
        "createdAt": "2026-12-18T02:58:56.029Z"
      },
      "transactionId": "100003",
      "productId": "coins100",
      "idempotent": false
    },
    "meta": {}
  }
}
```

**HTTP 400**

```json
{
  "status": 400,
  "query": {},
  "body": {
    "transactionId": "100001",
    "productId": "coins100",
    "signedTransaction": "<redacted>"
  },
  "result": {
    "error": {
      "code": "APPLE_SIGNATURE_INVALID",
      "message": "Apple 签名交易校验失败",
      "details": []
    },
    "meta": {
      "requestId": "2c695c15-fa11-4684-ac28-f2d9a58c0e81"
    }
  }
}
```

**HTTP 403**

```json
{
  "status": 403,
  "query": {},
  "body": {
    "transactionId": "100001",
    "productId": "coins100",
    "receiptData": "<redacted>"
  },
  "result": {
    "error": {
      "code": "APPLE_ACCOUNT_TOKEN_MISMATCH",
      "message": "此充值交易不属于当前账号",
      "details": []
    },
    "meta": {
      "requestId": "2a416be2-8b7a-446d-91c5-b8842304a485"
    }
  }
}
```

**HTTP 409**

```json
{
  "status": 409,
  "query": {},
  "body": {
    "transactionId": "100001",
    "productId": "coins100",
    "receiptData": "<redacted>"
  },
  "result": {
    "error": {
      "code": "REFUNDED",
      "message": "订单已冲正",
      "details": []
    },
    "meta": {
      "requestId": "ece3179e-4b20-498b-9f98-1e0145e20707"
    }
  }
}
```

**HTTP 503**

```json
{
  "status": 503,
  "query": {},
  "body": {
    "transactionId": "100001",
    "productId": "coins100",
    "receiptData": "<redacted>"
  },
  "result": {
    "error": {
      "code": "APPLE_VERIFICATION_UNAVAILABLE",
      "message": "Apple 校验服务暂时不可用，请稍后补单",
      "details": []
    },
    "meta": {
      "requestId": "0c26e143-f2b6-418a-817a-6fcfd60366e8"
    }
  }
}
```

## POST /api/v2/wallet/rewards/daily-check-in

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "claimed": true,
      "idempotent": false,
      "reward": "80",
      "currency": "COIN",
      "streak": 1,
      "balance": "100",
      "nextClaimAt": "2026-12-19T00:00:00.000Z"
    },
    "meta": {}
  }
}
```

## GET /api/v2/wallet/transactions

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "result": {
    "data": [
      {
        "id": "f4bfb3cd-5666-4ae7-bda9-02cc6d9d1f5e",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "type": "business_fee",
        "amount": "-80",
        "balanceAfter": "20",
        "currency": "COIN",
        "referenceType": "create_place_list",
        "referenceId": "30d59bb2-1b09-40a4-b674-73ebf71eda78",
        "note": "清单",
        "metadata": {
          "requestId": "<sample>"
        },
        "createdAt": "2026-12-18T02:58:54.920Z",
        "title": "清单",
        "direction": "expense"
      }
    ],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "total": 4,
      "totalPages": 1
    }
  }
}
```

## POST /api/v2/wallet/unlock/:contentId

**HTTP 200**

```json
{
  "status": 200,
  "query": {},
  "body": {},
  "result": {
    "data": {
      "wallet": {
        "id": "70f66d9d-2d71-4cae-a087-413d28305024",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "currency": "COIN",
        "balance": "10",
        "createdAt": "2026-12-18T02:58:54.877Z",
        "updatedAt": "2026-12-18T02:58:55.519Z"
      },
      "unlock": {
        "id": "a22a4d52-bd7b-486a-8c5b-a28f90749b15",
        "appId": "0ca19459-14b8-412b-b3fd-a9ae231f1bb2",
        "contentId": "1f9a17ad-af52-4f14-a1e0-5d2733c40378",
        "userId": "93ff73a7-03b4-4d68-8d8b-cf15f8472faa",
        "amount": "5",
        "createdAt": "2026-12-18T02:58:55.520Z"
      },
      "unlocked": true,
      "charged": true
    },
    "meta": {}
  }
}
```
